// SPDX-License-Identifier: Apache-2.0
// Reviewing the exact plan of one attempt, and deciding about it: authorise or reject, queue, cancel.
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test } from "vitest";

import type { Execution, Plan } from "../src/api/client";
import { bodyOf, failed, later, type Override, page, withWorkflow, writes } from "./api";
import {
  atAttempt, atProposal, attemptIn, CASE, DONE, EXECUTIONS, planIn, record, REFUSED, type State, withAttempts, withRun,
} from "./attempts";
import { address, APPROVED, CASE as OTHER_CASE, form, open, PROJECT as OTHER_PROJECT, proposalsOf, region } from "./review";

const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>("button", { name });
const click = async (name: string | RegExp) => {
  await waitFor(async () => { expect((await button(name)).disabled).toBe(false); });
  await userEvent.click(await button(name));
};
const opened = (state: State) => open(atAttempt(attemptIn(state)), withAttempts(state));
const AWAITING = attemptIn("awaiting");
const ID = AWAITING.id;
// As recorded. The worker printed the same hash for the file plan.json that it wrote.
const PLAN_SHA = "c6504c925a48348fdba4f1ef84ab0bf0070404b194167c4cc6831c177e063926";
const PLAN = `/executions/${ID}/plan`;
const sent = () => writes.map(({ path, body }) => ({ path, body: JSON.parse(body) as unknown }));

// --- The plan ---

test("before preparation the plan is missing, and nothing stands in for it", async () => {
  opened("preparing");
  const part = await region("Plan");
  expect(await part.findByText("There is no plan yet. The worker writes it once the mesh is ready.")).toBeTruthy();
  expect(screen.queryByRole("form", { name: /Decision|Queue/ })).toBeNull();
});

test("the review has the solver, image, mesh, inputs, commands, limits and code with complete hashes", async () => {
  opened("awaiting");
  const part = await region("Plan");
  await part.findByText("Plan SHA-256");
  const value = (label: string) => part.getByText(label).nextElementSibling?.textContent;
  // Copied from the recorded plan.
  expect(value("Plan SHA-256")).toBe(PLAN_SHA);
  expect(value("Execution ID")).toBe(ID);
  expect(value("Configuration SHA-256")).toBe("113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d");
  expect(value("Angle of attack")).toBe("5°");
  expect(value("Freestream velocity")).toBe("30 m/s");
  expect(value("Reynolds number")).toBe("2,000,000");
  expect(value("Iterations")).toBe("2,000");
  expect(value("Solver")).toBe("simpleFoam, OpenFOAM v1912 patch 200626");
  expect(value("Package")).toBe("1912.200626-1+b1");
  expect(value("Solver file")).toBe("/usr/bin/simpleFoam");
  expect(value("Solver file SHA-256")).toBe("643a887e67f0d058da69f2e9acbff7157e4e758c5a86ec370db09b69fdb0ec37");
  expect(value("Matches its package")).toBe("No");
  expect(value("Image")).toBe("sha256:2d250f9f9504e185b6af6425218bb31eaeef716fda1336ba30a38d1bb08a6580");
  expect(value("Mesh SHA-256")).toBe("113d1dbcc390c6f783591a6e44f5bef09d6b6541ca7924c3b682053bc52cfa7d");
  expect(value("Cells")).toBe("80,640");
  expect(value("Max skewness")).toBe("1.04062");
  expect(value("Max non orthogonality")).toBe("44.8944°");
  expect(value("Input manifest SHA-256")).toBe("0f333bdbbb26685d3322626af82aec933b81c009050c0d9777ef94924c16ef86");
  expect(value("Launcher")).toBe("scripts/run-case.sh");
  expect(value("In the container")).toBe("python -m simulation.run 5 --plan /plan.json --authorisation /authorisation.json");
  expect(value("Solver command")).toBe("/usr/bin/simpleFoam");
  expect(value("Limits")).toBe("--memory=4g --memory-swap=4g --cpus=2 --pids-limit=256");
  expect(value("Code SHA-256")).toBe("ac7980b144dea67d3f73ee4dda27703044fa8c792be5b1a2375bbdf05d88c41d");
  expect(value("Git commit")).toBe("097cb6a8ca770e319d460e3c73b062a69ed51878");
  expect(value("Modified files")).toBe("0");
  expect(part.getByText("12 input files, each with the hash of the approved configuration")).toBeTruthy();
  expect(part.getByText("7 mesh files")).toBeTruthy();
  const inputs = within(part.getByRole("table", { name: "SHA-256 of each input file" }));
  expect(inputs.getByRole("rowheader", { name: "system/controlDict" }).nextElementSibling?.textContent)
    .toBe("cc959c8ceea10d7a6128fc75a5ccd293a8985f42ab417fe2f54cfe60aa893157");
  expect(part.getByText(/TEST DATA. The installed solver is not the packaged OpenFOAM solver/)).toBeTruthy();
  expect(part.getByText(/A person must type RUN 5 at the terminal/)).toBeTruthy();
});

test("a plan from a checkout with changes says so", async () => {
  const answers = withAttempts("awaiting");
  const plan = planIn("awaiting");
  (plan.plan.code as Record<string, unknown>).modified_files = 3;
  answers[PLAN] = { status: 200, body: plan };
  open(atAttempt(AWAITING), answers);
  expect(await (await region("Plan")).findByText(/3 files that differed from the commit/)).toBeTruthy();
});

type Edit = (plan: Record<string, Record<string, unknown>>, of: Plan) => void;
const OTHER = "ab".repeat(32);
test.each<[string, Edit, RegExp]>([
  ["has another hash than the attempt", (_, of) => { of.plan_sha256 = OTHER; }, /The plan hash is not the one/],
  ["names another execution", (p) => { Object.assign(p, { execution_id: CASE.id }); }, /The execution is not the one/],
  ["has another configuration", (p) => { Object.assign(p.configuration ?? {}, { sha256: OTHER }); }, /The configuration is not the one/],
  ["has another approval", (p) => { Object.assign(p.configuration ?? {}, { approval_id: CASE.id }); }, /The configuration approval is not the one/],
  ["has another image", (p) => { Object.assign(p, { image: `sha256:${OTHER}` }); }, /The image is not the one/],
  ["has another mesh", (p) => { Object.assign(p.mesh ?? {}, { sha256: OTHER }); }, /The mesh is not the one/],
  ["has another manifest", (p) => { Object.assign(p.inputs ?? {}, { manifest_sha256: OTHER }); }, /The input manifest is not the one/],
  ["has an input that was not approved", (p) => { Object.assign(p.inputs?.files ?? {}, { "0/U": OTHER }); }, /The input files are not the ones/],
  ["lacks an approved input", (p) => { delete (p.inputs?.files as Record<string, string>)["0/U"]; }, /The input files are not the ones/],
  ["has no mesh file", (p) => {
    const files = Object.entries(p.inputs?.files ?? {}).filter(([path]) => !path.startsWith("constant/polyMesh/"));
    Object.assign(p.inputs ?? {}, { files: Object.fromEntries(files) });
  }, /The hash of the mesh file constant\/polyMesh\/points is missing/],
  ["lacks one file of the mesh", (p) => { delete (p.inputs?.files as Record<string, string>)["constant/polyMesh/neighbour"]; },
    /The hash of the mesh file constant\/polyMesh\/neighbour is missing/],
  ["has another origin", (p) => { Object.assign(p, { result_origin: "executed" }); }, /The origin of the result is not the one/],
  ["has a command this workbench does not know", (p) => { Object.assign(p.command ?? {}, { container: ["sh", "-c", "true"] }); }, /The command is not the one/],
  ["has other limits text", (p) => { Object.assign(p.command ?? {}, { limits: "--memory=4g; true" }); }, /The command is not the one/],
  ["does not name the solver file", (p) => { delete p.solver?.binary; }, /does not have everything/],
  ["does not say what is still required", (p) => { delete p.still_required; }, /does not have everything/],
])("nothing can be decided if the plan %s", async (_, edit, message) => {
  const answers = withAttempts("awaiting");
  const plan = planIn("awaiting");
  edit(plan.plan as Record<string, Record<string, unknown>>, plan);
  answers[PLAN] = { status: 200, body: plan };
  open(atAttempt(AWAITING), answers);
  const part = await region("Plan");
  expect((await part.findByText(message)).textContent).toMatch(/cannot be decided about here/);
  expect(screen.queryByRole("form", { name: /Decision|Queue/ })).toBeNull();
  // It can still be cancelled, which needs no plan.
  expect(document.querySelector("form[aria-label='Cancel this attempt']")).toBeTruthy();
});

// --- Deciding about it ---

const AUTHORISE = `POST /executions/${ID}/authorise`;
const decision = () => form("Decision about the plan");
const checkbox = async () => (await decision()).queryByRole<HTMLInputElement>("checkbox");
async function prepare(choice: "Authorise" | "Reject", comment = "") {
  const part = await decision();
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), choice);
  if (comment) fireEvent.change(part.getByRole("textbox", { name: /Comment/ }), { target: { value: comment } });
  await userEvent.click(part.getByRole("checkbox"));
  await waitFor(() => { expect(part.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  return part;
}

test("an authorisation needs a choice and a confirmation of the exact attempt and plan", async () => {
  opened("awaiting");
  const part = await decision();
  expect(part.getByText("Local development · unauthenticated.")).toBeTruthy();
  await click("Record the decision");
  expect(part.getByText("Choose a decision.")).toBeTruthy();
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Authorise");
  expect(part.getByText(/covers this one attempt with exactly this plan/)).toBeTruthy();
  expect(part.getByText(/does not replace the approval that a person types at the terminal/)).toBeTruthy();
  const box = part.getByRole<HTMLInputElement>("checkbox");
  expect(box.closest("label")?.textContent).toContain(`Execution ${ID}`);
  expect(box.closest("label")?.textContent).toContain(`Plan SHA-256 ${PLAN_SHA}`);
  await click("Authorise this plan");
  expect(part.getByText("Confirm what you reviewed.")).toBeTruthy();
  await userEvent.click(box);
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Reject");
  expect((await checkbox())?.checked).toBe(false);
  await click("Reject this plan");
  expect(writes).toHaveLength(0);
  // Nor does it come back with the first choice.
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Authorise");
  expect((await checkbox())?.checked).toBe(false);
  await click("Authorise this plan");
  expect(part.getByText("Confirm what you reviewed.")).toBeTruthy();
  expect(writes).toHaveLength(0);
});

test("an authorisation sends the reviewed hash once, and starts and queues nothing", async () => {
  const { answers } = opened("awaiting");
  const answer = later();
  answers[AUTHORISE] = answer.answer;
  const part = await prepare("Authorise", "Mesh and hashes checked.");
  const send = part.getByRole("button");
  fireEvent.click(send);
  fireEvent.click(send);
  fireEvent.submit(screen.getByRole("form", { name: "Decision about the plan" }));
  expect(sent()).toEqual([{ path: `/executions/${ID}/authorise`, body: { plan_sha256: PLAN_SHA, comment: "Mesh and hashes checked." } }]);
  record(answers, "authorised");
  answer.send(DONE.authorise.body);
  const outcome = await region("Request about an attempt");
  expect(await outcome.findByText(/was authorised. Recorded by local-developer, a local label. Nobody was authenticated/)).toBeTruthy();
  expect(outcome.getByText(PLAN_SHA)).toBeTruthy();
  expect(outcome.getByText(/started nothing, and does not replace the approval typed at the terminal/)).toBeTruthy();
  expect(await form("Queue this attempt")).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Decision about the plan" })).toBeNull();
  expect(document.querySelector(".command")).toBeNull();
  expect(writes).toHaveLength(1);
});

test("a rejection ends the attempt, and another one can be requested", async () => {
  const { answers } = opened("awaitingRejection");
  const { path, request, body } = DONE.reject;
  answers[`POST ${path}`] = { status: 200, body };
  await prepare("Reject", request.comment);
  record(answers, "rejected");
  await click("Reject this plan");
  expect(sent()).toEqual([{ path, body: request }]);
  expect(await screen.findByText(/was rejected. Recorded by local-developer/)).toBeTruthy();
  expect(await form("Request an attempt")).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Queue this attempt" })).toBeNull();
});

test("a stale plan is refused, its confirmation is discarded, and the next decision is a new intent", async () => {
  const { answers } = opened("awaiting");
  answers[AUTHORISE] = REFUSED.planMismatch;
  await prepare("Authorise", "Looks right");
  await click("Authorise this plan");
  expect(await screen.findByText("The authorisation was not recorded.")).toBeTruthy();
  expect(screen.getByText("plan_hash_mismatch")).toBeTruthy();
  const part = await decision();
  expect(part.getByRole<HTMLSelectElement>("combobox", { name: "Decision" }).value).toBe("");
  expect(await checkbox()).toBeNull();
  expect(part.getByRole<HTMLTextAreaElement>("textbox", { name: /Comment/ }).value).toBe("Looks right");
  await prepare("Authorise");
  await click("Authorise this plan");
  expect(writes).toHaveLength(2);
  expect(writes[1]?.key).not.toBe(writes[0]?.key);
});

test("another plan under the same attempt has to be confirmed again", async () => {
  const { answers } = opened("awaiting");
  await prepare("Authorise");
  // Made up: the database never changes a plan.
  record(answers, { execution: { ...AWAITING, plan_sha256: OTHER }, events: [] });
  answers[PLAN] = { status: 200, body: { ...planIn("awaiting"), plan_sha256: OTHER } };
  await click("Refresh");
  await waitFor(async () => { expect((await checkbox())?.closest("label")?.textContent).toContain(OTHER); });
  expect((await checkbox())?.checked).toBe(false);
  await click("Authorise this plan");
  expect(writes).toHaveLength(0);
  // The first one again is another change, and not what was confirmed before it.
  record(answers, "awaiting");
  await click("Refresh");
  await waitFor(async () => { expect((await checkbox())?.closest("label")?.textContent).toContain(PLAN_SHA); });
  expect((await checkbox())?.checked).toBe(false);
  await click("Authorise this plan");
  expect(writes).toHaveLength(0);
});

test("nothing can be decided while the attempts or the plan are read again", async () => {
  const { answers } = opened("awaiting");
  await prepare("Authorise");
  for (const path of [EXECUTIONS, PLAN, proposalsOf(CASE.id)]) {
    const [before, reading] = [answers[path] as { body: unknown }, later()];
    answers[path] = reading.answer;
    await click("Refresh");
    expect((await button("Authorise this plan")).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Decision about the plan" }));
    reading.send(before.body);
    answers[path] = before as Override;
    await waitFor(async () => { expect((await button("Authorise this plan")).disabled).toBe(false); });
  }
  expect(writes).toHaveLength(0);
});

test("if another configuration was approved meanwhile, the API refuses and the plan cannot be decided", async () => {
  const { answers } = opened("awaiting");
  answers[AUTHORISE] = failed(409, "configuration_not_approved", "The configuration is no longer approved. Its proposal is SUPERSEDED.");
  await prepare("Authorise");
  const { body } = answers[proposalsOf(CASE.id)] as { body: { items: object[] } };
  body.items = body.items.map((p) => ({ ...p, status: "SUPERSEDED" }));
  await click("Authorise this plan");
  expect(await screen.findByText("The authorisation was not recorded.")).toBeTruthy();
  expect(await screen.findByText(/This configuration is no longer the approved one/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Decision about the plan" })).toBeNull();
});

// --- Queueing and cancelling ---

test("queueing is a step of its own, and then only the terminal command is offered", async () => {
  const { answers } = opened("authorised");
  const part = await form("Queue this attempt");
  expect(part.getByText(PLAN_SHA)).toBeTruthy();
  expect(part.getByText(/starts nothing/)).toBeTruthy();
  answers[`POST /executions/${ID}/queue`] = { status: 200, body: DONE.queue.body };
  await waitFor(() => { expect(part.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  record(answers, "queued");
  await click("Queue this attempt");
  expect(sent()).toEqual([{ path: `/executions/${ID}/queue`, body: {} }]);
  expect(await screen.findByText(/was queued. This started nothing/)).toBeTruthy();
  await waitFor(() => { expect(document.querySelector(".command")?.textContent).toBe(`scripts/worker.sh run ${ID}`); });
  expect(screen.queryByRole("form", { name: "Queue this attempt" })).toBeNull();
});

test("an authorisation for another plan does not allow queueing", async () => {
  const execution = attemptIn("authorised");
  // Made up: the database refuses that.
  const changed = { ...execution, authorisation: { ...execution.authorisation as NonNullable<Execution["authorisation"]>, plan_sha256: OTHER } };
  open(atAttempt(execution), withAttempts({ execution: changed, events: [] }));
  expect(await (await region("Plan")).findByText(/The authorised plan is not the one/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Queue this attempt" })).toBeNull();
});

async function cancelling(comment = "") {
  await userEvent.click(await screen.findByText("Cancel this attempt", { selector: "summary" }));
  const part = await form("Cancel this attempt");
  if (comment) fireEvent.change(part.getByRole("textbox"), { target: { value: comment } });
  await waitFor(() => { expect(part.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  return part;
}

test.each<State>(["preparing", "awaiting", "authorised", "queued"])("an attempt that is %s can be cancelled, once confirmed", async (state) => {
  const { answers } = opened(state);
  answers[`POST /executions/${ID}/cancel`] = { status: 200, body: DONE.cancel.body };
  const part = await cancelling("Not today.");
  await userEvent.click(part.getByRole("button"));
  expect(part.getByText("Confirm which attempt to cancel.")).toBeTruthy();
  expect(writes).toHaveLength(0);
  await userEvent.click(part.getByRole("checkbox"));
  record(answers, "cancelled");
  await userEvent.click(part.getByRole("button"));
  expect(sent()).toEqual([{ path: `/executions/${ID}/cancel`, body: { comment: "Not today." } }]);
  expect(await screen.findByText(/was cancelled\./)).toBeTruthy();
  expect(await (await region("Selected attempt")).findByText("cancelled_by_request")).toBeTruthy();
  expect(document.querySelector("form[aria-label='Cancel this attempt']")).toBeNull();
});

test("if a worker was faster, the API refuses the cancellation and says how to stop it", async () => {
  const { answers } = opened("queued");
  answers[`POST /executions/${ID}/cancel`] = REFUSED.cancelHeld;
  const part = await cancelling();
  await userEvent.click(part.getByRole("checkbox"));
  record(answers, { execution: { ...attemptIn("claimed"), id: ID }, events: [] });
  await userEvent.click(part.getByRole("button"));
  expect(sent()).toEqual([{ path: `/executions/${ID}/cancel`, body: {} }]);
  expect(await screen.findByText("The cancellation was not recorded.")).toBeTruthy();
  expect(screen.getByText(/Stop it with Ctrl-C at the worker's terminal/)).toBeTruthy();
  await waitFor(() => { expect(document.querySelector("form[aria-label='Cancel this attempt']")).toBeNull(); });
});

// --- Lost answers ---

test("a lost request for an attempt is found in the records and opened without another one", async () => {
  const { answers } = open(atProposal, withAttempts("cancelled"));
  answers["POST /executions"] = "offline";
  await form("Request an attempt");
  record(answers, "cancelled", "awaitingRejection");
  await click("Request an attempt");
  expect(await screen.findByText("It is not known whether the request for an attempt was recorded.")).toBeTruthy();
  await click("Open the new attempt");
  expect(new URLSearchParams(window.location.search).get("execution")).toBe(attemptIn("awaitingRejection").id);
  expect(writes).toHaveLength(1);
});

test("a lost authorisation that was recorded is found, and repeating it is the identical request", async () => {
  const { answers } = opened("awaiting");
  answers[AUTHORISE] = "offline";
  await prepare("Authorise", DONE.authorise.request.comment);
  record(answers, "authorised");
  await click("Authorise this plan");
  expect(await screen.findByText("It is not known whether the authorisation was recorded.")).toBeTruthy();
  expect(await screen.findByText(/They have exactly this decision/)).toBeTruthy();
  // Until that is settled it cannot be queued.
  const queue = await form("Queue this attempt");
  expect(queue.getByRole<HTMLButtonElement>("button").disabled).toBe(true);
  answers[AUTHORISE] = Response.json(DONE.authoriseReplayed.body, { headers: { "Idempotency-Replayed": "true" } });
  await click("Send the same request again");
  expect(await screen.findByText(/repeated its first answer/)).toBeTruthy();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

test.each<[string, State, State, RegExp]>([
  ["queue", "authorised", "authorised", /Nothing has changed. The attempt is now authorised. The request could still arrive/],
  ["queue", "authorised", "queued", /The attempt is now queued/],
  ["cancel", "queued", "queued", /Nothing has changed. The attempt is now queued/],
  ["cancel", "queued", "cancelled", /The attempt is now cancelled/],
])("a lost %s from %s is judged by the attempt, now %s", async (action, before, after, message) => {
  const { answers } = opened(before);
  answers[`POST /executions/${ID}/${action}`] = new Response("<html>", { status: 504 });
  if (action === "queue") {
    await form("Queue this attempt");
    record(answers, after);
    await click("Queue this attempt");
  } else {
    const part = await cancelling();
    await userEvent.click(part.getByRole("checkbox"));
    record(answers, after);
    await userEvent.click(part.getByRole("button"));
  }
  expect(await screen.findByText(message)).toBeTruthy();
  expect(writes).toHaveLength(1);
});

// --- Configurations and attempts exclude each other ---

const recorded = (proposal: string) => address({ project: OTHER_PROJECT.id, workflow_case: OTHER_CASE.id, proposal });
const WAITING = (bodyOf("validate-waiting") as { id: string }).id;
const goTo = (search: string) => {
  window.history.pushState(null, "", search);
  fireEvent.popState(window);
};

test("while a decision about a configuration is open, no attempt can be requested, and the other way round", async () => {
  const none = { [`/executions?proposal_id=${APPROVED.id}&limit=100&offset=0`]: page([]) };
  const { answers } = open(recorded(WAITING), { ...withWorkflow(), ...none });
  answers[`POST /proposals/${WAITING}/approve`] = "offline";
  const decide = await form("Decision about the configuration");
  await userEvent.selectOptions(decide.getByRole("combobox", { name: "Decision" }), "Approve");
  await userEvent.click(decide.getByRole("checkbox"));
  await click("Approve this configuration");
  await screen.findByText(/It is not known/);
  goTo(recorded(APPROVED.id));
  const request = await form("Request an attempt");
  expect(await request.findByText(/a check or a decision about a configuration of this case is still open/)).toBeTruthy();
  fireEvent.submit(screen.getByRole("form", { name: "Request an attempt" }));
  expect(writes).toHaveLength(1);
  await click("Stop following it");
  answers["POST /executions"] = "offline";
  await click("Request an attempt");
  expect(await screen.findByText("It is not known whether the request for an attempt was recorded.")).toBeTruthy();
  goTo(recorded(WAITING));
  const again = await form("Decision about the configuration");
  expect(again.getByText(/a request about an attempt of this case is still open/)).toBeTruthy();
  fireEvent.submit(screen.getByRole("form", { name: "Decision about the configuration" }));
  expect(writes).toHaveLength(2);
  // It is still in view, and leads back.
  await click("Open it");
  expect(new URLSearchParams(window.location.search).get("proposal")).toBe(APPROVED.id);
});

test.each<[string, () => { search: string; answers: Record<string, Override> }]>([
  ["a plan with problems in its decision", () => ({ search: atAttempt(AWAITING), answers: withAttempts("preparationFailed", "awaiting") })],
  ["a queued attempt", () => ({ search: atAttempt(attemptIn("queued")), answers: withAttempts("queued") })],
  ["a recorded run", () => { const { answers, execution } = withRun("COMPLETED"); return { search: atAttempt(execution), answers }; }],
])("no accessibility violations, %s", async (_, given) => {
  const { search, answers } = given();
  open(search, answers);
  await screen.findByText("API ready");
  await (await region("Plan")).findByText("Plan SHA-256");
  if (search === atAttempt(AWAITING) && screen.queryByRole("form", { name: "Decision about the plan" })) {
    await userEvent.selectOptions((await decision()).getByRole("combobox", { name: "Decision" }), "Authorise");
    await click("Authorise this plan");
  }
  document.querySelectorAll("details").forEach((d) => { d.open = true; });
  await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Reading)/)).toHaveLength(0); });
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
});
