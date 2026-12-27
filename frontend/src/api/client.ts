// SPDX-License-Identifier: Apache-2.0
// The only place that talks to the API. It reads, and it asks the API to compare two runs,
// which changes nothing.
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
type Page<T> = { items: T[]; total: number; limit: number; offset: number };

const BASE = "/api/v1";
const PAGE = 100; // The most the API returns at once.
const TIMEOUT = 20_000;
// Statuses that a proxy answers with when the API behind it does not.
const GATEWAY = new Set([502, 504]);

/**
 * A failure to read something. `code` is the API's own, or one of ours below. `status` is
 * null if there was no answer, or none that could be used.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number | null;
  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function get(path: string, signal: AbortSignal, question?: object): Promise<Response> {
  const headers = { Accept: "application/json, */*" };
  try {
    return await fetch(path, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT)]),
      headers,
      ...(question && {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(question),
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
  if (typeof error.code === "string" && typeof error.message === "string")
    return new ApiError(error.code, error.message, GATEWAY.has(response.status) ? null : response.status);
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
async function getAll<T>(path: string, signal: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  for (;;) {
    const separator = path.includes("?") ? "&" : "?";
    const url = `${BASE}${path}${separator}limit=${PAGE}&offset=${items.length}`;
    const page = (await getObject(url, signal)) as Page<T>;
    if (!Array.isArray(page.items) || typeof page.total !== "number") throw unexpected();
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
