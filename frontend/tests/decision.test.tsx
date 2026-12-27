// SPDX-License-Identifier: Apache-2.0
// Checking a draft, reviewing the exact configuration, and deciding about it. The answers are the
// recorded ones. Where a test needs another, it is put together from them and says so.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test } from "vitest";

import type { Proposal, Revision } from "../src/api/client";
import { answered, bodyOf, failed, later, LIST, type Override, withWorkflow, writes } from "./api";
import { address, APPROVED, CASE, DRAFT, form, INVALID, open, PROJECT, proposalsOf, region } from "./review";

const WAITING = bodyOf("validate-waiting") as Proposal;
/** The recorded draft after its check: the answer about an equal request, under this ID. */
const CHECKED: Proposal = { ...bodyOf("validate-approved") as Proposal, ...pick(DRAFT) };
function pick({ id, requested_parameters, original_request, created_at }: Proposal) {
  return { id, requested_parameters, original_request, created_at };
}
const at = (proposal: Proposal) => address({ project: PROJECT.id, workflow_case: CASE.id, proposal: proposal.id });
const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>("button", { name });
const click = async (name: string | RegExp) => {
  await waitFor(async () => { expect((await button(name)).disabled).toBe(false); });
  await userEvent.click(await button(name));
};
/** The API now has these instead of the ones with the same IDs. */
function record(answers: Record<string, Override>, ...changed: Proposal[]) {
  const { body } = answers[proposalsOf(CASE.id)] as { body: { items: Proposal[] } };
  body.items = body.items.map((p) => changed.find(({ id }) => id === p.id) ?? p);
}

// --- Checking a draft ---

test("a draft is checked only when asked, after saying what that can replace", async () => {
  const { answers } = open(at(DRAFT));
  const check = await form("Check this draft");
  expect(check.getByText(/replaces the proposal that waits for a decision now/).textContent).toContain(WAITING.id);
  expect(writes).toHaveLength(0);
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: CHECKED };
  record(answers, CHECKED, { ...WAITING, status: "SUPERSEDED" });
  await click("Check this draft");
  expect(writes.map(({ path, body }) => ({ path, body }))).toEqual([{ path: `/proposals/${DRAFT.id}/validate`, body: "{}" }]);
  const outcome = await region("Check and decision");
  // The notice stays, whoever decides about it later.
  expect(outcome.getByText(/The API checked/).textContent).toBe(`The API checked proposal ${DRAFT.id} and found it valid. This decided nothing.`);
  expect(screen.queryByRole("form", { name: "Check this draft" })).toBeNull();
});

test("an invalid proposal is not a success: every reason is given and nothing can be decided", async () => {
  const { answers } = open(at(DRAFT));
  const invalid: Proposal = { ...INVALID, ...pick(DRAFT) };
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: invalid };
  await form("Check this draft");
  record(answers, invalid);
  await click("Check this draft");
  expect((await region("Check and decision")).getByText(/found it invalid/).closest(".withheld")).toBeTruthy();
  const selected = await region("Selected proposal");
  expect(await selected.findByText(/supports angle_of_attack of 0 or 5 deg only/)).toBeTruthy();
  expect(selected.getByText(/Unsupported configuration/)).toBeTruthy();
  expect(selected.getByText(/unsupported_value/)).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Configuration review" })).toBeNull();
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
});

test("a reason that says nothing is no result of a check, and the same request recovers the result", async () => {
  const { answers } = open(at(DRAFT));
  const invalid: Proposal = { ...INVALID, ...pick(DRAFT) };
  const empty: Proposal = { ...invalid, validation: { ...invalid.validation as NonNullable<Proposal["validation"]>, issues: [{}] } };
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: empty };
  await form("Check this draft");
  record(answers, empty);
  await click("Check this draft");
  expect(await screen.findByText("It is not known whether the check was recorded.")).toBeTruthy();
  const selected = await region("Selected proposal");
  expect(await selected.findByText("The API gave a reason that cannot be read.")).toBeTruthy();
  expect(selected.queryByText(/\{\}/)).toBeNull();
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: invalid };
  record(answers, invalid);
  await click("Send the same request again");
  expect(await selected.findByText(/supports angle_of_attack of 0 or 5 deg only/)).toBeTruthy();
  expect(screen.queryByText(/It is not known/)).toBeNull();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

test("a configuration without the hash of an input file is not offered for a decision, and the same request recovers it", async () => {
  const { answers } = open(at(DRAFT));
  // The differences and the digest stay as they were recorded.
  const incomplete = structuredClone(CHECKED);
  const { input_sha256: hashes } = incomplete.proposed_revision?.configuration as { input_sha256: Record<string, string> };
  expect(incomplete.differences).toContainEqual(expect.objectContaining({ field: "input_sha256/0/U", proposed: hashes["0/U"] }));
  delete hashes["0/U"];
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: incomplete };
  await form("Check this draft");
  record(answers, incomplete, { ...WAITING, status: "SUPERSEDED" });
  await click("Check this draft");
  expect(await screen.findByText("It is not known whether the check was recorded.")).toBeTruthy();
  const review = await region("Configuration review");
  expect(await review.findByText(/did not give everything that has to be reviewed/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: CHECKED };
  record(answers, CHECKED, { ...WAITING, status: "SUPERSEDED" });
  await click("Send the same request again");
  expect(await decision()).toBeTruthy();
  expect(screen.queryByText(/It is not known/)).toBeNull();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

// --- Reviewing the configuration ---

const DIGEST = "dc304fbe9bc57fa20fd40fd190149156c537ba80c81ad05d694c5404afc4d4d4";
const BASE_DIGEST = "113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d";
const REVISIONS = `/cases/${CASE.id}/revisions${LIST}`;
const rowsOf = (table: HTMLElement) => Object.fromEntries(within(table).getAllByRole("row").slice(1).map((row) =>
  [within(row).getByRole("rowheader").textContent, within(row).getAllByRole("cell").map((c) => c.textContent)]));

test("the review has both revisions, every change with its unit, and what stays the same", async () => {
  open(at(WAITING));
  const review = await region("Configuration review");
  expect((await review.findAllByText(DIGEST)).length).toBeGreaterThan(0);
  expect(review.getByText(BASE_DIGEST)).toBeTruthy();
  const changes = rowsOf(review.getByRole("table", { name: "Values that change" }));
  // From the recorded differences. The current value is that of revision 2, the proposed of revision 1.
  expect(changes["Angle of attack Physical"]).toEqual(["5°", "0°"]);
  expect(changes["Lift direction Derived"]).toEqual(["(−0.08715574274765817, 0.9961946980917455, 0)", "(0, 1, 0)"]);
  expect(changes["Velocity components Derived"]).toEqual(["(29.885840942752367, 2.614672282429745, 0) m/s", "(30, 0, 0) m/s"]);
  expect(Object.keys(changes)).toHaveLength(4);
  const same = rowsOf(review.getByRole("table", { name: "Values that stay the same" }));
  expect(same["Density Physical, template default"]).toEqual(["1.225 kg/m³", "1.225 kg/m³"]);
  expect(same["Turbulence model Solver"]).toEqual(["kOmegaSST", "kOmegaSST"]);
  expect(same["outlet Boundary conditions"]?.[0]).toBe("zero gradient, fixed pressure of 0");
  expect(review.getByText("12 rendered input files, 3 of them different")).toBeTruthy();
  expect(within(review.getByRole("table", { name: "Values that change" })).getAllByRole("columnheader").map((h) => h.textContent))
    .toEqual(["Setting", "Current, revision 2", "Proposed, revision 1"]);
});

test("the review has the reference values, assumptions, conventions, warnings and the request", async () => {
  open(at(WAITING));
  const review = await region("Configuration review");
  await review.findByText("Reference values and axes");
  const value = (label: string) => review.getAllByText(label)[0]?.nextElementSibling?.textContent;
  expect(value("Reference area")).toBe("1 m²");
  expect(value("Reynolds number")).toBe("2,000,000");
  expect(value("Lift axis")).toBe("(0, 1, 0)");
  expect(value("Pitching moment")).toMatch(/about -Z at the quarter chord, positive nose up/);
  expect(value("Classification")).toBe("Supported");
  expect(review.getAllByText(/fully turbulent, transition is not modelled/).length).toBeGreaterThan(0);
  expect(review.getByText(/Numerical convergence is not physical validation/)).toBeTruthy();
  expect(document.querySelectorAll(".warnings li")).toHaveLength(3);
  expect(document.querySelector(".verbatim")?.textContent).toBe("Back to 0 degrees.");
});

test("the first configuration of a case has nothing to be compared with", async () => {
  open(at(bodyOf("approve-first") as Proposal));
  const review = await region("Configuration review");
  expect(await review.findByText(/This was the first configuration of the case/)).toBeTruthy();
  const all = review.getByRole("table", { name: "All values" });
  expect(within(all).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Setting", "Proposed, revision 1"]);
  expect(review.queryByRole("table", { name: "Values that stay the same" })).toBeNull();
  // It was replaced since, so nothing can be decided.
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
});

test.each<[string, (answers: Record<string, Override>) => void, RegExp]>([
  ["the revision it was compared with is missing", (answers) => {
    const { body } = answers[REVISIONS] as { body: { items: Revision[]; total: number } };
    body.items = body.items.filter((r) => r.id !== WAITING.base_revision_id);
    body.total = body.items.length;
  }, /is not among those of this case/],
  ["a difference is missing", (answers) => {
    record(answers, { ...WAITING, differences: WAITING.differences?.slice(1) ?? null });
  }, /are not those between the two stored configurations/],
  ["a difference is about nothing in them", (answers) => {
    record(answers, { ...WAITING, differences: [...WAITING.differences ?? [], { field: "physical/camber", previous: 1, proposed: 2 }] });
  }, /are not those between the two stored configurations/],
  ["the revision it was compared with has no hash of an input file", (answers) => {
    const { body } = answers[REVISIONS] as { body: { items: Revision[] } };
    const base = body.items.find((r) => r.id === WAITING.base_revision_id);
    delete (base?.configuration as { input_sha256: Record<string, string> }).input_sha256["0/U"];
  }, /The revision it was compared with, .* is incomplete/],
  ["there is no check result", (answers) => { record(answers, { ...WAITING, validation: null }); }, /did not give everything/],
])("nothing can be decided if %s", async (_, change, message) => {
  const answers = withWorkflow();
  change(answers);
  open(at(WAITING), answers);
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
});

// --- Deciding ---

const APPROVE = `POST /proposals/${WAITING.id}/approve`;
/** The recorded approval, about the waiting proposal. */
const decided = (decision: "approved" | "rejected", comment: string | null = null): Proposal => {
  const by = APPROVED.decision;
  if (!by) throw new Error("No recorded decision");
  return {
    ...WAITING, status: decision === "approved" ? "APPROVED" : "REJECTED",
    decision: {
      ...by, decision, comment, proposal_id: WAITING.id, revision_id: WAITING.proposed_revision_id ?? "", configuration_sha256: DIGEST,
    },
  };
};
const decision = () => form("Decision about the configuration");
async function prepare(choice: "Approve" | "Reject", comment = "") {
  const part = await decision();
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), choice);
  if (comment) fireEvent.change(part.getByRole("textbox", { name: /Comment/ }), { target: { value: comment } });
  await userEvent.click(part.getByRole("checkbox"));
  await waitFor(() => { expect(part.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  return part;
}
const checkbox = async () => (await decision()).queryByRole<HTMLInputElement>("checkbox");

test("an approval needs a choice and a confirmation of the exact proposal and digest", async () => {
  open(at(WAITING));
  const part = await decision();
  expect(part.getByText("Local development · unauthenticated.")).toBeTruthy();
  expect(part.queryByRole("textbox", { name: /reviewer|name/i })).toBeNull();
  await click("Record the decision");
  expect(part.getByText("Choose a decision.")).toBeTruthy();
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Approve");
  expect(part.getByText(/It does not permit a solver run/)).toBeTruthy();
  expect(part.getByText(/It cancels every attempt of this case that no worker holds yet/).textContent).toContain(APPROVED.id);
  const box = part.getByRole<HTMLInputElement>("checkbox");
  expect(box.closest("label")?.textContent).toContain(`Proposal ${WAITING.id}`);
  expect(box.closest("label")?.textContent).toContain(DIGEST);
  await click("Approve this configuration");
  expect(part.getByText("Confirm what you reviewed.")).toBeTruthy();
  expect(document.activeElement).toBe(box);
  await userEvent.click(box);
  // The confirmation was for an approval, and does not serve for a rejection.
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Reject");
  expect((await checkbox())?.checked).toBe(false);
  await click("Reject this configuration");
  expect(writes).toHaveLength(0);
  // Nor does it come back with the first choice.
  await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Approve");
  expect((await checkbox())?.checked).toBe(false);
  await click("Approve this configuration");
  expect(part.getByText("Confirm what you reviewed.")).toBeTruthy();
  expect(writes).toHaveLength(0);
});

test("an approval sends the reviewed hash once, and is shown as no permission to run", async () => {
  const { answers } = open(at(WAITING));
  const answer = later();
  answers[APPROVE] = answer.answer;
  const part = await prepare("Approve", "  Fine for a first look. ");
  const send = part.getByRole("button");
  fireEvent.click(send);
  fireEvent.click(send);
  fireEvent.submit(screen.getByRole("form", { name: "Decision about the configuration" }));
  expect(writes.map(({ path, body }) => ({ path, body: JSON.parse(body) as unknown }))).toEqual([{
    path: `/proposals/${WAITING.id}/approve`,
    body: { configuration_sha256: DIGEST, comment: "  Fine for a first look. " },
  }]);
  const approved = decided("approved", "  Fine for a first look. ");
  record(answers, approved, { ...APPROVED, status: "SUPERSEDED" });
  answer.send(approved);
  const outcome = await region("Check and decision");
  expect(await outcome.findByText(/was approved. Recorded by local-developer, a local label. Nobody was authenticated/)).toBeTruthy();
  expect(outcome.getByText(DIGEST)).toBeTruthy();
  expect(outcome.getByText("This does not permit a solver run.")).toBeTruthy();
  const selected = await region("Approved configuration");
  expect(await selected.findByText(/This is the one approved configuration of the case/)).toBeTruthy();
  expect(selected.getByText(DIGEST)).toBeTruthy();
  // It stays selected, for the steps that follow.
  expect(new URLSearchParams(window.location.search).get("proposal")).toBe(WAITING.id);
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
  expect(writes).toHaveLength(1);
});

test("a rejection without a comment sends none", async () => {
  const { answers } = open(at(WAITING));
  const rejected = decided("rejected");
  answers[`POST /proposals/${WAITING.id}/reject`] = { status: 200, body: rejected };
  const part = await prepare("Reject", "   ");
  expect(part.queryByText(/It cancels every attempt/)).toBeNull();
  record(answers, rejected);
  await click("Reject this configuration");
  expect(JSON.parse(writes[0]?.body ?? "")).toEqual({ configuration_sha256: DIGEST });
  expect(await screen.findByText(/was rejected. Recorded by local-developer/)).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Approved configuration" })).toBeNull();
});

test("a refused hash discards the confirmation, keeps the words, and is a new intent afterwards", async () => {
  const { answers } = open(at(WAITING));
  answers[APPROVE] = answered("hashMismatch");
  await prepare("Approve", "Looks right");
  await click("Approve this configuration");
  expect(await screen.findByText("The approval was not recorded.")).toBeTruthy();
  expect(screen.getByText(/does not match this proposal. Review it again/)).toBeTruthy();
  const part = await decision();
  expect(part.getByRole<HTMLSelectElement>("combobox", { name: "Decision" }).value).toBe("");
  expect(await checkbox()).toBeNull();
  expect(part.getByRole<HTMLTextAreaElement>("textbox", { name: /Comment/ }).value).toBe("Looks right");
  await prepare("Approve");
  await click("Approve this configuration");
  expect(writes).toHaveLength(2);
  expect(writes[1]?.key).not.toBe(writes[0]?.key);
});

test("another digest under the same proposal has to be confirmed again", async () => {
  const { answers } = open(at(WAITING));
  await prepare("Approve");
  // Made up: the API never changes the revision of a checked proposal.
  const other = "ab".repeat(32);
  record(answers, { ...WAITING, proposed_revision: { ...WAITING.proposed_revision as Revision, configuration_sha256: other } });
  await click("Refresh");
  await waitFor(async () => { expect((await checkbox())?.closest("label")?.textContent).toContain(other); });
  expect((await checkbox())?.checked).toBe(false);
  await click("Approve this configuration");
  expect(writes).toHaveLength(0);
  // The first one again is another change, and not what was confirmed before it.
  record(answers, WAITING);
  await click("Refresh");
  await waitFor(async () => { expect((await checkbox())?.closest("label")?.textContent).toContain(DIGEST); });
  expect((await checkbox())?.checked).toBe(false);
  await click("Approve this configuration");
  expect(writes).toHaveLength(0);
});

test("a proposal that was replaced meanwhile can no longer be decided", async () => {
  const { answers } = open(at(WAITING));
  await prepare("Approve");
  answers[APPROVE] = failed(409, "invalid_transition", "A proposal that is SUPERSEDED cannot become APPROVED.");
  record(answers, { ...WAITING, status: "SUPERSEDED" });
  await click("Approve this configuration");
  expect(await screen.findByText("The approval was not recorded.")).toBeTruthy();
  expect(await screen.findByText(/Another proposal of this case replaced this one/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: /Decision/ })).toBeNull();
});

test("nothing can be decided while the proposals or the revisions are read again", async () => {
  const { answers } = open(at(WAITING));
  await prepare("Approve");
  for (const path of [REVISIONS, proposalsOf(CASE.id)]) {
    const [before, reading] = [answers[path] as { body: unknown }, later()];
    answers[path] = reading.answer;
    await click("Refresh");
    expect((await button("Approve this configuration")).disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Decision about the configuration" }));
    reading.send(before.body);
    answers[path] = before as Override;
    await waitFor(async () => { expect((await button("Approve this configuration")).disabled).toBe(false); });
  }
  expect(writes).toHaveLength(0);
});

// --- Lost answers ---

test("a lost approval that was recorded is found, and repeating it is the identical request", async () => {
  const { answers } = open(at(WAITING));
  answers[APPROVE] = "offline";
  await prepare("Approve", "Yes");
  const approved = decided("approved", "Yes");
  record(answers, approved, { ...APPROVED, status: "SUPERSEDED" });
  await click("Approve this configuration");
  expect(await screen.findByText("It is not known whether the approval was recorded.")).toBeTruthy();
  expect(await screen.findByText(/They have exactly this decision/)).toBeTruthy();
  answers[APPROVE] = Response.json(approved, { headers: { "Idempotency-Replayed": "true" } });
  await click("Send the same request again");
  expect(await screen.findByText(/repeated its first answer/)).toBeTruthy();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

test("while an outcome is unknown nothing else of the case can be checked or decided", async () => {
  const { answers } = open(at(WAITING));
  answers[APPROVE] = new Response("<html>", { status: 502 });
  await prepare("Approve", "Yes");
  await click("Approve this configuration");
  expect(await screen.findByText(/Nothing has changed: the proposal is awaiting approval. The request could still arrive/)).toBeTruthy();
  // What was sent is still in view, and cannot be changed.
  const box = await checkbox();
  expect(box?.checked).toBe(true);
  expect(box?.closest("fieldset")?.disabled).toBe(true);
  act(() => {
    window.history.pushState(null, "", at(DRAFT));
    fireEvent.popState(window);
  });
  const draft = await form("Check this draft");
  expect(draft.getByText(/a request about another proposal of this case is still open/)).toBeTruthy();
  fireEvent.submit(screen.getByRole("form", { name: "Check this draft" }));
  expect(writes).toHaveLength(1);
  await click("Open this proposal");
  await click("Stop following it");
  expect((await decision()).getByRole<HTMLSelectElement>("combobox", { name: "Decision" }).value).toBe("");
  expect(await checkbox()).toBeNull();
});

test("a lost rejection is not taken for the decision that somebody else recorded", async () => {
  const { answers } = open(at(WAITING));
  answers[`POST /proposals/${WAITING.id}/reject`] = "offline";
  await prepare("Reject");
  record(answers, decided("approved"));
  await click("Reject this configuration");
  expect(await screen.findByText(/They do not have this decision.*another decision was recorded: approved/)).toBeTruthy();
  answers[`POST /proposals/${WAITING.id}/reject`] =
    failed(409, "invalid_transition", "A proposal that is APPROVED cannot become REJECTED.");
  await click("Send the same request again");
  expect(await screen.findByText("The rejection was not recorded.")).toBeTruthy();
});

test("a lost check is found by what became of the draft", async () => {
  const { answers } = open(at(DRAFT));
  answers[`POST /proposals/${DRAFT.id}/validate`] = failed(500, "internal_error", "An internal error occurred.");
  await form("Check this draft");
  record(answers, CHECKED, { ...WAITING, status: "SUPERSEDED" });
  await click("Check this draft");
  expect(await screen.findByText("It is not known whether the check was recorded.")).toBeTruthy();
  expect(await screen.findByText(/The proposal has been checked, and is now awaiting approval/)).toBeTruthy();
  expect(writes).toHaveLength(1);
});

test("a draft that comes back from its check is no success, and the same request recovers the result", async () => {
  const { answers } = open(at(DRAFT));
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: DRAFT };
  await click("Check this draft");
  expect(await screen.findByText("It is not known whether the check was recorded.")).toBeTruthy();
  expect(screen.getByText("unexpected_response")).toBeTruthy();
  answers[`POST /proposals/${DRAFT.id}/validate`] = { status: 200, body: CHECKED };
  record(answers, CHECKED, { ...WAITING, status: "SUPERSEDED" });
  await click("Send the same request again");
  expect(await decision()).toBeTruthy();
  expect(screen.queryByText(/It is not known/)).toBeNull();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

test.each([
  ["a decision with problems", WAITING, "Decision about the configuration"],
  ["a draft to check", DRAFT, "Check this draft"],
])("no accessibility violations, %s", async (_, proposal, name) => {
  open(at(proposal));
  await screen.findByText("API ready");
  const part = await form(name);
  if (proposal === WAITING) {
    await userEvent.selectOptions(part.getByRole("combobox", { name: "Decision" }), "Approve");
    await click("Approve this configuration");
  }
  await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Reading)/)).toHaveLength(0); });
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
});
