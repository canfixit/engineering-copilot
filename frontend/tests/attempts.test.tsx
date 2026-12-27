// SPDX-License-Identifier: Apache-2.0
// Asking for an attempt at an approved configuration, and following it to its recorded run.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import type { Execution } from "../src/api/client";
import { commandFor } from "../src/terminal";
import { failed, later, page, writes } from "./api";
import {
  atAttempt, atProposal, attemptIn, CASE, DONE, ended, EXECUTIONS, PROJECT, PROPOSAL, record, REFUSED, RUNS, type State,
  SUPERSEDED, withAttempts, withRun,
} from "./attempts";
import { form, open, proposalsOf, region } from "./review";

const button = (name: string | RegExp) => screen.findByRole<HTMLButtonElement>("button", { name });
const click = async (name: string | RegExp) => {
  await waitFor(async () => { expect((await button(name)).disabled).toBe(false); });
  await userEvent.click(await button(name));
};
const query = () => Object.fromEntries(new URLSearchParams(window.location.search));
const selected = () => region("Selected attempt");
/** Every command that is on the page, from the terminal's point of view. */
const commands = () => [...document.querySelectorAll(".command")].map((c) => c.textContent);
const opened = (state: State) => open(atAttempt(attemptIn(state)), withAttempts(state));

afterEach(() => { vi.useRealTimers(); });

// --- Asking for one ---

test("an attempt is requested only when asked, once, and is then selected", async () => {
  const { answers } = open(atProposal, withAttempts());
  const part = await form("Request an attempt");
  expect(part.getByText(/starts nothing/)).toBeTruthy();
  expect(part.getByText(PROPOSAL.proposed_revision?.configuration_sha256 ?? "")).toBeTruthy();
  expect(writes).toHaveLength(0);
  const answer = later();
  answers["POST /executions"] = answer.answer;
  await waitFor(() => { expect(part.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  const send = part.getByRole("button");
  fireEvent.click(send);
  fireEvent.click(send);
  fireEvent.submit(screen.getByRole("form", { name: "Request an attempt" }));
  expect(writes.map(({ path, body }) => ({ path, body: JSON.parse(body) as unknown })))
    .toEqual([{ path: "/executions", body: { proposal_id: PROPOSAL.id } }]);
  record(answers, "preparing");
  answer.send(DONE.request.body, 201);
  expect((await selected()).getAllByText(attemptIn("preparing").id).length).toBeGreaterThan(0);
  expect(query()).toEqual({
    view: "review", project: PROJECT.id, workflow_case: CASE.id, proposal: PROPOSAL.id, execution: DONE.request.body.id,
  });
  // One unfinished attempt at a time.
  expect(await screen.findByText(/An approved configuration has at most one unfinished attempt/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Request an attempt" })).toBeNull();
  expect(writes).toHaveLength(1);
});

test("the notice of a request stays true after the attempt was prepared", async () => {
  const { answers } = open(atProposal, withAttempts());
  answers["POST /executions"] = { status: 201, body: DONE.request.body };
  await form("Request an attempt");
  record(answers, "preparing");
  await click("Request an attempt");
  await selected();
  record(answers, "awaiting");
  await click("Refresh");
  await (await region("Plan")).findByText("Plan SHA-256");
  const notice = await region("Request about an attempt");
  expect(notice.getByText(/was requested/).textContent).toBe(`Attempt ${ID} was requested. This prepared and started nothing.`);
});

test("a retry is a new attempt, and those before it stay on record", async () => {
  open(atProposal, withAttempts("cancelled", "rejected", "preparationFailed"));
  const part = await region("Attempts");
  const rows = (await part.findAllByRole("row")).slice(1);
  expect(rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent.slice(2))).toEqual(["Cancelled", "Rejected", "Failed"]);
  expect((await form("Request an attempt")).getByText(/A retry is a new attempt, with a plan, an authorisation and a typed approval of its own/)).toBeTruthy();
  expect(part.queryByRole("button", { name: /retry|again|launch|start|run/i })).toBeNull();
});

test("a request that the API refuses gives its reason", async () => {
  const { answers } = open(atProposal, withAttempts());
  answers["POST /executions"] = REFUSED.exists;
  await form("Request an attempt");
  record(answers, "preparing");
  await click("Request an attempt");
  expect(await screen.findByText("The request for an attempt was not recorded.")).toBeTruthy();
  expect(screen.getByText(/is still PREPARING/)).toBeTruthy();
  expect(query().execution).toBeUndefined();
});

test("nothing can be requested for a configuration that was replaced, and its attempts stay readable", async () => {
  const answers = withAttempts("superseded");
  answers[proposalsOf(CASE.id)] = SUPERSEDED;
  open(atAttempt(attemptIn("superseded")), answers);
  expect((await selected()).getByText("Another configuration was approved for this case.")).toBeTruthy();
  expect((await selected()).getByText("configuration_superseded")).toBeTruthy();
  expect(screen.getByText(/This configuration is no longer the approved one/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Request an attempt" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Approved configuration" })).toBeNull();
});

test("an attempt of another configuration in the address shows nothing in its place", async () => {
  open(atAttempt({ ...attemptIn("queued"), id: CASE.id }), withAttempts("queued"));
  expect(await screen.findByText(`This configuration has no attempt with the ID ${CASE.id}.`)).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Selected attempt" })).toBeNull();
  expect(commands()).toEqual([]);
});

// --- What it waits for, and the terminal ---

const ID = attemptIn("queued").id;
test.each<[State, string[], RegExp]>([
  ["preparing", [`scripts/worker.sh prepare ${ID}`], /No flow solver is involved/],
  ["awaiting", [], /Nothing has started/],
  ["authorised", [], /Nothing has started/],
  ["queued", [`scripts/worker.sh run ${ID}`], /Only that approval, typed there by a person, starts the solver/],
  ["claimed", ["scripts/worker.sh recover"], /checks everything again/],
  ["launching", ["scripts/worker.sh recover"], /asks for the typed approval/],
  ["cancelled", [], /has ended/],
  ["rejected", [], /has ended/],
])("while it is %s, only the command for that step is shown", async (state, expected, text) => {
  opened(state);
  expect((await selected()).getByText(text)).toBeTruthy();
  expect(commands()).toEqual(expected);
  // Text only. Nothing sends, copies or answers it.
  expect(document.querySelector(".command button, .command a, .command input")).toBeNull();
  expect((await selected()).queryByText(/%|remaining|estimated/i)).toBeNull();
  expect(document.querySelector("progress, [role=progressbar]")).toBeNull();
});

test("no command is ever made from anything but the ID of an execution", () => {
  expect(commandFor("run", ID)).toBe(`scripts/worker.sh run ${ID}`);
  for (const text of ["", `${ID}; true`, `${ID}\n`, ID.toUpperCase(), "$(id)", "--help"])
    for (const step of ["prepare", "run", "recover"] as const) expect(commandFor(step, text)).toBeNull();
});

test("an attempt that a worker is preparing is not offered to another one", async () => {
  // Put together: a claim is not recorded for a preparation.
  const { worker, claimed_at, heartbeat_at } = attemptIn("claimed");
  const execution: Execution = { ...attemptIn("preparing"), worker, claimed_at, heartbeat_at };
  open(atAttempt(execution), withAttempts({ execution, events: [] }));
  expect((await selected()).getByText(/A worker is making the mesh and the plan/)).toBeTruthy();
  expect((await selected()).getByText("worker-recording")).toBeTruthy();
  expect(commands()).toEqual(["scripts/worker.sh recover"]);
});

test("the events are those the API recorded, in order, with who made each", async () => {
  opened("notTyped");
  const part = await region("Attempt events");
  const rows = (await part.findAllByRole("row")).slice(1);
  expect(rows.map((row) => within(row).getByRole("rowheader").textContent)).toEqual([
    "Preparing", "Awaiting execution approval", "Authorised", "Queued", "Claimed", "Launching", "Cancelled",
  ]);
  expect(rows.map((row) => within(row).getAllByRole("cell")[2]?.textContent)).toEqual(
    ["API", "Worker", "API", "API", "Worker, worker-recording", "Worker, worker-recording", "Worker, worker-recording"]);
  expect(rows[6]?.textContent).toContain("Nobody typed the approval phrase.");
  expect(rows[0]?.textContent).toContain("2026-12-27 13:43:39 UTC");
});

test.each<[State, string, RegExp]>([
  ["preparationFailed", "preparation_failed", /Meshing failed. See prepared\/prepare.log./],
  ["revalidationFailed", "revalidation_failed", /Input hash or file list changed/],
  ["notTyped", "typed_approval_not_given", /Nobody typed the approval phrase/],
])("an attempt that ended as %s gives the recorded reason, and has no run", async (state, code, message) => {
  opened(state);
  const part = await selected();
  expect(part.getByText(code)).toBeTruthy();
  expect(part.getAllByText(message).length).toBeGreaterThan(0);
  expect(part.getByText(/No run was recorded/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Inspect the recorded run/ })).toBeNull();
  expect(screen.queryByRole("form", { name: /Cancel|Queue|Decision/ })).toBeNull();
});

// --- Following it ---

const LOOK = 10_000;
const look = () => { act(() => { vi.advanceTimersByTime(LOOK); }); };
const fakeTimers = () => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); };

test("a change at the terminal is noticed, and only then everything is read again", async () => {
  fakeTimers();
  const { answers, requests } = opened("queued");
  await region("Attempt events");
  await screen.findByRole("form", { name: "Cancel this attempt" });
  const [lists, one] = [`GET /api/v1${EXECUTIONS}`, `GET /api/v1/executions/${ID}`];
  const count = (request: string) => requests.filter((r) => r === request).length;
  const before = count(lists);
  look();
  await waitFor(() => { expect(count(one)).toBe(1); });
  expect(count(lists)).toBe(before);
  // The same attempt, claimed.
  const claimed: Execution = { ...attemptIn("claimed"), id: ID, plan_sha256: attemptIn("queued").plan_sha256 };
  record(answers, { execution: claimed, events: [] });
  look();
  expect(await (await selected()).findByText(/checks everything again/)).toBeTruthy();
  expect(count(lists)).toBe(before + 1);
  await waitFor(() => { expect(screen.queryByRole("form", { name: "Cancel this attempt" })).toBeNull(); });
  expect(requests.every((r) => r.startsWith("GET "))).toBe(true);
});

test("a look that fails is said, and what is shown stays", async () => {
  fakeTimers();
  const { answers } = opened("launching");
  await selected();
  const { id } = attemptIn("launching");
  answers[`/executions/${id}`] = "offline";
  look();
  expect(await screen.findByText(/What is shown may be out of date/)).toBeTruthy();
  expect((await selected()).getByText(/asks for the typed approval/)).toBeTruthy();
  answers[`/executions/${id}`] = { status: 200, body: { ...attemptIn("launching"), heartbeat_at: "2026-12-27T13:45:09Z" } };
  look();
  expect(await screen.findByText("2026-12-27 13:45:09 UTC")).toBeTruthy();
  expect(screen.queryByText(/may be out of date/)).toBeNull();
});

test("an attempt that has ended is not read again by itself", async () => {
  fakeTimers();
  const { requests } = opened("cancelled");
  await selected();
  look();
  look();
  expect(requests).not.toContain(`GET /api/v1/executions/${ID}`);
});

// --- Its result ---

test("a running solver has no progress, result or cancellation here", async () => {
  const running = ended("RUNNING");
  open(atAttempt(running.execution), withAttempts(running));
  const part = await selected();
  expect(part.getByText(/only the terminal shows how far it is/)).toBeTruthy();
  expect(part.getByText(/press Ctrl-C at that terminal/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Cancel this attempt" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Recorded run" })).toBeNull();
  expect(commands()).toEqual(["scripts/worker.sh recover"]);
});

test("a completed attempt keeps origin, outcome, convergence and validation apart, and leads to its run", async () => {
  const { answers, execution, run } = withRun("COMPLETED");
  open(atAttempt(execution), answers);
  expect((await selected()).getByText(/says nothing about convergence/)).toBeTruthy();
  const part = await region("Recorded run");
  expect(await part.findByText(/Synthetic test data, not CFD/)).toBeTruthy();
  const state = async (name: string) => within(await part.findByRole("group", { name })).getByText(/./, { selector: ".badge" }).textContent;
  expect(await state("Execution")).toBe("● Completed");
  await waitFor(async () => { expect(await state("Numerical convergence")).toBe("✓ Converged"); });
  expect(await state("Physical validation")).toBe("! Not validated");
  // No coefficient is shown here.
  expect(part.queryByText(/Lift|Drag|Cl|Cd/)).toBeNull();
  await click("Inspect the recorded run");
  expect(query()).toMatchObject({ case: CASE.id, run: run.id });
  expect(query().view).toBeUndefined();
});

test("a solver that failed has a run too, with the recorded failure", async () => {
  const { answers, execution, run } = withRun("FAILED");
  open(atAttempt(execution), answers);
  expect((await selected()).getByText("solver_failed")).toBeTruthy();
  const part = await region("Recorded run");
  await waitFor(() => { expect(part.getByText("Not assessable")).toBeTruthy(); });
  expect((await selected()).getByText(run.failure ?? "")).toBeTruthy();
  expect((await form("Request an attempt")).getByText(/A retry is a new attempt/)).toBeTruthy();
});

test.each([
  ["is missing from the case", []],
  ["belongs to another attempt", [{ ...withRun("COMPLETED").run, execution_id: ID }]],
])("a run that %s is not shown as the result", async (_, runs) => {
  const { answers, execution } = withRun("COMPLETED");
  answers[RUNS] = page(runs);
  open(atAttempt(execution), answers);
  expect(await (await region("Recorded run")).findByText(/The records of this case do not have the run/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Inspect the recorded run" })).toBeNull();
});

test("attempts that cannot be read are said to be unavailable, and none can be requested", async () => {
  open(atProposal, { ...withAttempts(), [EXECUTIONS]: failed(503, "database_unavailable", "The database is busy.") });
  expect(await screen.findByText("Could not load the attempts.")).toBeTruthy();
  expect(screen.queryByRole("form", { name: "Request an attempt" })).toBeNull();
});
