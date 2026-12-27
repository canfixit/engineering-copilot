// SPDX-License-Identifier: Apache-2.0
// The only place that talks to the API. It reads, asks the API to compare two runs, which
// changes nothing, and has one function for each change that ADR 0002 allows.
import { type Check, exactly, isId, isObject, isSha256, isText, orNull, shaped } from "../shape";
import type { components } from "./schema";

type Schemas = components["schemas"];
export type Project = Schemas["ProjectOut"];
export type Case = Schemas["CaseOut"];
export type Revision = Schemas["RevisionOut"];
export type Run = Schemas["RunOut"];
export type RunEvent = Schemas["RunEventOut"];
export type Assessment = Schemas["AssessmentOut"];
export type Artifact = Schemas["ArtifactOut"];
export type Readiness = Schemas["Readiness"];
export type Comparison = Schemas["ComparisonOut"];
export type Template = Schemas["TemplateOut"];
export type Parameters = Schemas["Parameters"];
export type Proposal = Schemas["ProposalOut"];
export type Execution = Schemas["ExecutionOut"];
export type ExecutionEvent = Schemas["ExecutionEventOut"];
export type Plan = Schemas["PlanOut"];
type Page<T> = { items: T[]; total: number; limit: number; offset: number };

const BASE = "/api/v1";
const PAGE = 100; // The most the API returns at once.
const TIMEOUT = 20_000;
// Statuses that a proxy answers with when the API behind it does not.
const GATEWAY = new Set([502, 504]);

/**
 * A failed request. `code` is the API's own, or one of ours below. `status` is null if there
 * was no answer, or none that could be used.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number | null;
  readonly details: unknown[];
  constructor(code: string, message: string, status: number | null = null, details: unknown[] = []) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** Reads `path`, or sends it `question`. Only a request that changes a record has a `key`. */
async function get(path: string, signal: AbortSignal, question?: object, key?: string): Promise<Response> {
  const headers = { Accept: "application/json, */*", ...(key && { "Idempotency-Key": key }) };
  try {
    return await fetch(path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]),
      headers,
      ...(question && {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(question),
        ...(key && { credentials: "omit", redirect: "error" }),
      }),
    });
  } catch (cause) {
    if (signal.aborted) throw cause;
    throw new ApiError("api_unreachable", "The API did not answer.");
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function failure(response: Response): Promise<ApiError> {
  const body = await json(response);
  const error = isObject(body) && isObject(body.error) ? body.error : {};
  // The proxy writes "api_unreachable" in the API's format, but then the API said nothing.
  if (typeof error.code === "string" && typeof error.message === "string") {
    const status = GATEWAY.has(response.status) ? null : response.status;
    return new ApiError(error.code, error.message, status, Array.isArray(error.details) ? error.details : []);
  }
  if (GATEWAY.has(response.status)) return new ApiError("api_unreachable", "The API did not answer.");
  return new ApiError(`http_${response.status}`, `The API answered with status ${response.status}.`, response.status);
}

const unexpected = () =>
  new ApiError("unexpected_response", "The answer did not come from the Engineering Copilot API.");

/** The types come from the API's description. Only the outline is checked at run time. */
async function getObject(path: string, signal: AbortSignal, question?: object): Promise<Record<string, unknown>> {
  const response = await get(path, signal, question);
  if (!response.ok) throw await failure(response);
  const body = await json(response);
  if (!isObject(body)) throw unexpected();
  return body;
}

/** Every item of a list, however many pages it takes. A partial list is never returned. */
async function getAll<T>(path: string, signal: AbortSignal, check: Check = () => true): Promise<T[]> {
  const items: T[] = [];
  for (;;) {
    const separator = path.includes("?") ? "&" : "?";
    const url = `${BASE}${path}${separator}limit=${PAGE}&offset=${items.length}`;
    const page = (await getObject(url, signal)) as Page<T>;
    if (!Array.isArray(page.items) || typeof page.total !== "number" || !page.items.every(check))
      throw unexpected();
    items.push(...page.items);
    if (items.length >= page.total) return items;
    if (page.items.length === 0)
      throw new ApiError("incomplete_list", "The list changed while it was read. Refresh to try again.");
  }
}

const id = encodeURIComponent;

export type Tree = { project: Project; cases: Case[] }[];
export async function loadTree(_: string, signal: AbortSignal): Promise<Tree> {
  const [projects, cases] = await Promise.all([
    getAll<Project>("/projects", signal),
    getAll<Case>("/cases", signal),
  ]);
  return projects.map((project) => ({
    project,
    cases: cases.filter((c) => c.project_id === project.id),
  }));
}

export type CaseRecords = { runs: Run[]; revisions: Revision[] };
export async function loadCase(caseId: string, signal: AbortSignal): Promise<CaseRecords> {
  const [runs, revisions] = await Promise.all([
    getAll<Run>(`/runs?case_id=${id(caseId)}`, signal),
    getAll<Revision>(`/cases/${id(caseId)}/revisions`, signal),
  ]);
  return { runs, revisions };
}

/** Null if the run was never assessed, which is an answer and not a failure. */
export async function loadAssessment(runId: string, signal: AbortSignal): Promise<Assessment | null> {
  try {
    return (await getObject(`${BASE}/runs/${id(runId)}/assessment`, signal)) as Assessment;
  } catch (error) {
    if (error instanceof ApiError && error.code === "not_assessed") return null;
    throw error;
  }
}

export function loadEvents(runId: string, signal: AbortSignal): Promise<RunEvent[]> {
  return getAll<RunEvent>(`/runs/${id(runId)}/events`, signal);
}

export function loadArtifacts(runId: string, signal: AbortSignal): Promise<Artifact[]> {
  return getAll<Artifact>(`/runs/${id(runId)}/artifacts`, signal);
}

/** Two run IDs in order, the reference first. */
export type PairId = `${string} ${string}`;

/**
 * The API alone decides whether two runs can be compared, and calculates the differences.
 * A withheld comparison is an answer. An answer about any other pair, or about this one in
 * the other order, would have the wrong signs, so it is refused.
 */
export async function loadComparison(pair: PairId, signal: AbortSignal): Promise<Comparison> {
  const [reference, other] = pair.split(" ");
  const question = { reference_run_id: reference, other_run_id: other };
  const answer = (await getObject(`${BASE}/comparisons`, signal, question)) as Partial<Comparison>;
  const { status, runs, reasons, compatibility, warnings, differences } = answer;
  const complete = [runs, reasons, compatibility, warnings].every(Array.isArray) &&
    (status === "withheld" || (status === "compared" && isObject(differences)));
  const asked = runs?.length === 2 &&
    runs[0]?.role === "reference" && runs[0].run_id === reference &&
    runs[1]?.role === "other" && runs[1].run_id === other;
  if (!complete || !asked) throw unexpected();
  return answer as Comparison;
}

export function contentUrl(artifactId: string): string {
  return `${BASE}/artifacts/${id(artifactId)}/content`;
}

/** The API checks the file against its recorded SHA-256 before it sends it. */
export async function loadImage(artifactId: string, signal: AbortSignal): Promise<Blob> {
  const response = await get(contentUrl(artifactId), signal);
  if (!response.ok) throw await failure(response);
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw unexpected();
  return blob;
}

/** A CSV evidence file, after the same check. */
export async function loadCsv(artifactId: string, signal: AbortSignal): Promise<string> {
  const response = await get(contentUrl(artifactId), signal);
  if (!response.ok) throw await failure(response);
  if (!response.headers.get("Content-Type")?.startsWith("text/csv")) throw unexpected();
  return response.text();
}

/** `/health/ready` describes itself with status 200 and 503 alike. */
export async function loadReadiness(_: string, signal: AbortSignal): Promise<Readiness> {
  const response = await get("/health/ready", signal);
  const body = await json(response.clone());
  if (isObject(body) && isObject(body.checks)) return body as Readiness;
  throw response.ok ? unexpected() : await failure(response);
}

// --- The workflow of docs/adr/0002-workbench-workflow.md ---

const isTemplate = shaped({
  id: isId, key: isText, version: isText, name: isText, solver: isText,
  parameters: isObject, capabilities: isObject, definition_sha256: isSha256,
});
const PROPOSAL = {
  id: isId,
  case_id: isId,
  status: isText,
  original_request: orNull(isText),
  requested_parameters: isObject,
  base_revision_id: orNull(isId),
  proposed_revision_id: orNull(isId),
  proposed_revision: orNull(shaped({ id: isId, configuration: isObject, configuration_sha256: isSha256 })),
  differences: orNull((value) => Array.isArray(value) && value.every(isObject)),
  validation: orNull(shaped({ issues: Array.isArray, warnings: Array.isArray, defaulted_parameters: Array.isArray })),
  decision: orNull(shaped({
    id: isId, configuration_sha256: isSha256, decision: isText, reviewer: isText, identity_kind: isText,
  })),
};
const EXECUTION = {
  id: isId,
  proposal_id: isId,
  revision_id: isId,
  configuration_sha256: isSha256,
  configuration_approval_id: isId,
  status: isText,
  status_detail: orNull(isObject),
  result_origin: orNull(isText),
  plan_sha256: orNull(isSha256),
  input_manifest_sha256: orNull(isSha256),
  mesh_sha256: orNull(isSha256),
  environment_image: orNull(isText),
  authorisation: orNull(shaped({
    execution_id: isId, plan_sha256: isSha256, decision: isText, reviewer: isText, identity_kind: isText,
  })),
  run_id: orNull(isId),
};

/** One segment of an address. Any other spelling than the API's own is refused by the proxies. */
function segment(value: string): string {
  if (!isId(value)) throw new ApiError("invalid_id", "This is not the ID of a record. Nothing was sent.");
  return value;
}

export function loadTemplates(_: string, signal: AbortSignal): Promise<Template[]> {
  return getAll<Template>("/templates", signal, isTemplate);
}

export function loadProposals(caseId: string, signal: AbortSignal): Promise<Proposal[]> {
  return getAll<Proposal>(`/proposals?case_id=${id(caseId)}`, signal, shaped({ ...PROPOSAL, case_id: exactly(caseId) }));
}

export function loadExecutions(proposalId: string, signal: AbortSignal): Promise<Execution[]> {
  const check = shaped({ ...EXECUTION, proposal_id: exactly(proposalId) });
  return getAll<Execution>(`/executions?proposal_id=${id(proposalId)}`, signal, check);
}

export async function loadExecution(executionId: string, signal: AbortSignal): Promise<Execution> {
  const found = await getObject(`${BASE}/executions/${id(executionId)}`, signal);
  if (!shaped({ ...EXECUTION, id: exactly(executionId) })(found)) throw unexpected();
  return found as Execution;
}

const isEvent = shaped({
  sequence: Number.isInteger, from_status: orNull(isText), to_status: isText, actor: isText, worker: orNull(isText),
  detail: isObject, occurred_at: isText,
});
export function loadExecutionEvents(executionId: string, signal: AbortSignal): Promise<ExecutionEvent[]> {
  return getAll<ExecutionEvent>(`/executions/${id(executionId)}/events`, signal, isEvent);
}

/** Null until a person has prepared the execution at the terminal. */
export async function loadPlan(executionId: string, signal: AbortSignal): Promise<Plan | null> {
  try {
    const found = await getObject(`${BASE}/executions/${id(executionId)}/plan`, signal);
    if (!shaped({ execution_id: exactly(executionId), plan_sha256: isSha256, plan: isObject })(found)) throw unexpected();
    return found as Plan;
  } catch (error) {
    if (error instanceof ApiError && error.code === "plan_not_ready") return null;
    throw error;
  }
}

/**
 * `key` names one intent of a person. The API acts once on a key and repeats its first answer,
 * so the same key may only ever go with the same request. Aborting does not undo anything.
 */
export type Sending = { key: string; signal: AbortSignal };
/** A repeated answer is the first one, and the record may have changed since. */
export type Answered<T> = { value: T; replayed: boolean };

/** True unless it is certain that the request changed nothing. */
export function isUncertain(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.code !== "invalid_id" && (error.status === null || error.status >= 500);
}

async function change<T>(
  path: string,
  body: object,
  { key, signal }: Sending,
  status: 200 | 201,
  check: Check,
): Promise<Answered<T>> {
  // The mode stays "cors", the default. In any other mode the page's no-referrer policy makes
  // the browser send "Origin: null", which the proxies and the API refuse.
  const response = await get(`${BASE}${path}`, signal, body, key);
  if (!response.ok) throw await failure(response);
  const value = await json(response);
  if (response.status !== status || !check(value)) throw unexpected();
  return { value: value as T, replayed: response.headers.get("Idempotency-Replayed") === "true" };
}

export function createProject(body: Schemas["ProjectCreate"], sending: Sending): Promise<Answered<Project>> {
  return change("/projects", body, sending, 201, shaped({ id: isId, name: isText }));
}

export function createCase(body: Schemas["CaseCreate"], sending: Sending): Promise<Answered<Case>> {
  const { project_id, template_id } = body;
  const check = shaped({ id: isId, name: isText, project_id: exactly(project_id), template_id: exactly(template_id) });
  return change("/cases", body, sending, 201, check);
}

/** Records a draft. Nothing is checked or approved by it. */
export function createProposal(body: Schemas["ProposalCreate"], sending: Sending): Promise<Answered<Proposal>> {
  return change("/proposals", body, sending, 201, shaped({ ...PROPOSAL, case_id: exactly(body.case_id) }));
}

async function changeProposal(
  proposalId: string, action: "validate" | "approve" | "reject", body: object, sending: Sending, expected: Check,
): Promise<Answered<Proposal>> {
  const check = shaped({ ...PROPOSAL, id: exactly(proposalId) });
  return change(`/proposals/${segment(proposalId)}/${action}`, body, sending, 200, (value) => check(value) && expected(value));
}

/**
 * The two results of a check: invalid, with the reasons, or a configuration to review. A repeated
 * answer is the first one, so it is one of these too. A draft that comes back says nothing.
 */
const isChecked: Check = (value) => isInvalid(value) || (isReviewable(value) && isObject(value) &&
  isObject(value.proposed_revision) && value.proposed_revision.id === value.proposed_revision_id);
const isInvalid = shaped({
  status: exactly("INVALID"), proposed_revision: exactly(null), decision: exactly(null),
  validation: shaped({ valid: exactly(false), issues: (value) => Array.isArray(value) && value.length > 0 && value.every(isObject) }),
});
const isReviewable = shaped({
  status: exactly("AWAITING_APPROVAL"), differences: Array.isArray, decision: exactly(null),
  validation: shaped({ valid: exactly(true) }),
});

/** The answer can be a proposal that is INVALID, with the reasons. */
export function validateProposal(proposalId: string, sending: Sending): Promise<Answered<Proposal>> {
  return changeProposal(proposalId, "validate", {}, sending, isChecked);
}

/** The answer has to have this very decision, about the hash that was sent. */
const decided = (decision: Schemas["Decision"], { configuration_sha256 }: Schemas["DecisionCreate"]) =>
  shaped({ decision: shaped({ decision: exactly(decision), configuration_sha256: exactly(configuration_sha256) }) });

/** `configuration_sha256` is the hash that was reviewed. Never one that was calculated or read later. */
export function approveProposal(proposalId: string, body: Schemas["DecisionCreate"], sending: Sending): Promise<Answered<Proposal>> {
  return changeProposal(proposalId, "approve", body, sending, decided("approved", body));
}

export function rejectProposal(proposalId: string, body: Schemas["DecisionCreate"], sending: Sending): Promise<Answered<Proposal>> {
  return changeProposal(proposalId, "reject", body, sending, decided("rejected", body));
}

/** Asks for one attempt. A person prepares and launches it at the terminal. */
export function requestExecution(body: Schemas["ExecutionCreate"], sending: Sending): Promise<Answered<Execution>> {
  return change("/executions", body, sending, 201, shaped({ ...EXECUTION, proposal_id: exactly(body.proposal_id) }));
}

async function changeExecution(
  executionId: string, action: "authorise" | "reject" | "queue" | "cancel", body: object, sending: Sending, expected: Record<string, Check>,
): Promise<Answered<Execution>> {
  const check = shaped({ ...EXECUTION, id: exactly(executionId), ...expected });
  return change(`/executions/${segment(executionId)}/${action}`, body, sending, 200, check);
}

/** The answer has to have this very decision, about this execution and the plan hash that was sent. */
const planDecided = (executionId: string, decision: Schemas["Decision"], { plan_sha256 }: Schemas["ExecutionDecisionCreate"]) => ({
  plan_sha256: exactly(plan_sha256),
  authorisation: shaped({
    execution_id: exactly(executionId), decision: exactly(decision), plan_sha256: exactly(plan_sha256),
  }),
});

/** `plan_sha256` is the hash of the plan that was reviewed. This starts nothing. */
export function authoriseExecution(
  executionId: string, body: Schemas["ExecutionDecisionCreate"], sending: Sending,
): Promise<Answered<Execution>> {
  return changeExecution(executionId, "authorise", body, sending,
    { status: exactly("AUTHORISED"), ...planDecided(executionId, "approved", body) });
}

export function rejectExecution(
  executionId: string, body: Schemas["ExecutionDecisionCreate"], sending: Sending,
): Promise<Answered<Execution>> {
  return changeExecution(executionId, "reject", body, sending,
    { status: exactly("REJECTED"), ...planDecided(executionId, "rejected", body) });
}

/** Offers an authorised execution to the worker, which a person starts at the terminal. */
export function queueExecution(executionId: string, sending: Sending): Promise<Answered<Execution>> {
  return changeExecution(executionId, "queue", {}, sending, { status: exactly("QUEUED") });
}

export function cancelExecution(executionId: string, body: Schemas["ExecutionCancel"], sending: Sending): Promise<Answered<Execution>> {
  return changeExecution(executionId, "cancel", body, sending, { status: exactly("CANCELLED") });
}
