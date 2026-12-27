// SPDX-License-Identifier: Apache-2.0
// Attempts at one approved configuration, as the API and the worker's database steps recorded them
// with the stub in its image. tests/data/README.md says what was never run.
import type { Case, Execution, ExecutionEvent, Plan, Project, Proposal, Run } from "../src/api/client";
import { type Override, page, synthetic, syntheticFailed, withWorkflow } from "./api";
import executions from "./data/executions.json";
import { address, proposalsOf } from "./review";

type Answer = { status: number; body: unknown };
export type State = keyof typeof executions.states;
type Exchange<B> = Answer & { path: string; request: B; body: Execution; replayed: boolean };

export const attemptIn = (state: State) => structuredClone(executions.states[state].execution) as Execution;
export const eventsIn = (state: State) => structuredClone(executions.states[state].events) as ExecutionEvent[];
export function planIn(state: State): Plan {
  const plan = (executions.plans as Record<string, Plan>)[attemptIn(state).id];
  if (!plan) throw new Error(`No recorded plan of ${state}`);
  return structuredClone(plan);
}

const { request, authorise, authoriseReplayed, reject, queue, cancel } = executions.mutations;
/** What was sent and what the API answered. */
export const DONE = {
  request: request as Exchange<{ proposal_id: string }>,
  authorise: authorise as Exchange<{ plan_sha256: string; comment: string }>,
  authoriseReplayed: authoriseReplayed as Exchange<{ plan_sha256: string; comment: string }>,
  reject: reject as Exchange<{ plan_sha256: string; comment: string }>,
  queue: queue as Exchange<object>,
  cancel: cancel as Exchange<{ comment: string }>,
};
const { exists, planMismatch, queueCancelled, cancelHeld, requestNotApproved } = executions.mutations;
export const REFUSED = { exists, planMismatch, queueCancelled, cancelHeld, requestNotApproved };

const ANSWERS = executions.answers as Record<string, Answer>;
const itemsAt = <T,>(path: string) => (structuredClone(ANSWERS[path]?.body) as { items: T[] }).items;
const LISTS = "?limit=100&offset=0";
export const PROJECT = itemsAt<Project>(`/projects${LISTS}`)[0] as Project;
export const CASE = itemsAt<Case>(`/cases${LISTS}`)[0] as Case;
export const PROPOSAL = itemsAt<Proposal>(proposalsOf(CASE.id))[0] as Proposal;
/** After another configuration of the case was approved. */
export const SUPERSEDED = (executions.afterAnotherApproval as Record<string, Answer>)[proposalsOf(CASE.id)] as Answer;
export const EXECUTIONS = `/executions?proposal_id=${PROPOSAL.id}&limit=100&offset=0`;
export const RUNS = `/runs?case_id=${CASE.id}&limit=100&offset=0`;

export const atProposal = address({ project: PROJECT.id, workflow_case: CASE.id, proposal: PROPOSAL.id });
export const atAttempt = ({ id }: Execution) =>
  address({ project: PROJECT.id, workflow_case: CASE.id, proposal: PROPOSAL.id, execution: id });

/** The API now has these attempts, in this order, with their events. */
export function record(answers: Record<string, Override>, ...attempts: (State | { execution: Execution; events: ExecutionEvent[] })[]): void {
  const found = attempts.map((a) => typeof a === "string" ? { execution: attemptIn(a), events: eventsIn(a) } : a);
  answers[EXECUTIONS] = page(found.map(({ execution }) => execution));
  for (const { execution: { id, plan_sha256 }, execution, events } of found) {
    const plan = (executions.plans as Record<string, Plan>)[id];
    answers[`/executions/${id}`] = { status: 200, body: execution };
    answers[`/executions/${id}/events${LISTS}`] = page(events);
    answers[`/executions/${id}/plan`] = plan && plan_sha256 !== null ? { status: 200, body: structuredClone(plan) }
      : { status: 404, body: { error: { code: "plan_not_ready", message: "There is no plan yet.", details: [] } } };
  }
}

export function withAttempts(...attempts: Parameters<typeof record>[1][]): Record<string, Override> {
  const answers: Record<string, Override> = { ...withWorkflow(), ...structuredClone(ANSWERS) };
  record(answers, ...attempts);
  return answers;
}

/**
 * MADE UP. No approval was typed and nothing was launched when the attempts were recorded, so what
 * follows is put together: the recorded attempt that was being launched, moved on as
 * backend/app/services/worker.py does, and a run of the stub from recorded.json under its ID.
 */
export function ended(as: "RUNNING" | "COMPLETED" | "FAILED") {
  const execution = attemptIn("launching");
  const of = as === "FAILED" ? syntheticFailed : synthetic;
  const run: Run = { ...structuredClone(of.run), execution_id: execution.id, revision_id: execution.revision_id };
  const typed = { typed_approval: "RUN 5", typed_at: "2026-12-27T13:44:04.000000+00:00" };
  const detail = { code: as === "FAILED" ? "solver_failed" : "solver_exited", message: run.failure, exit_code: run.exit_code };
  const events = eventsIn("launching");
  const add = (to_status: Execution["status"], more: Record<string, unknown>) => {
    const last = events[events.length - 1] as ExecutionEvent;
    events.push({ ...last, sequence: last.sequence + 1, from_status: last.to_status, to_status, detail: more });
  };
  add("RUNNING", typed);
  if (as === "RUNNING") return { execution: { ...execution, status: as, status_detail: typed }, events, run, of };
  add(as, detail);
  return { execution: { ...execution, status: as, status_detail: detail, run_id: run.id }, events, run, of };
}
/** The attempt has ended and its run is recorded. */
export function withRun(as: "COMPLETED" | "FAILED") {
  const made = ended(as);
  const answers = withAttempts(made);
  answers[RUNS] = page([made.run]);
  return { ...made, answers };
}
