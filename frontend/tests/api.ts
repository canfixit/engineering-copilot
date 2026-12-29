// SPDX-License-Identifier: Apache-2.0
// Stands in for the network. It answers with recorded API responses, or with what a test sets.
import { vi } from "vitest";

import type { Artifact, Assessment, Case, Comparison, Project, Revision, Run } from "../src/api/client";
import { type EligiblePair, isCompared, type PairRun } from "../src/pair";
import comparisons from "./data/comparisons.json";
import real from "./data/executed.json";
import recorded from "./data/recorded.json";
import workflow from "./data/workflow.json";

type Answer = { status: number; body: unknown };
type Answers = Record<string, Answer>;
const EXECUTED = real as unknown as
  { projects: Project[]; cases: Case[]; answers: Answers; comparisons: Answers };
const RECORDED = recorded as unknown as Answers;
const COMPARED: Answers = { ...comparisons as unknown as Answers, ...EXECUTED.comparisons };
export const LIST = "?limit=100&offset=0";
type Exchange = Answer & { path: string; request: unknown; replayed: boolean };
/** Each POST of the recorded workflow, by name: what was sent and what the API answered. */
export const EXCHANGES: Record<keyof typeof workflow.mutations, Exchange> = workflow.mutations;
const PROPOSED: Answers = workflow.answers;
export const body = (path: string): unknown => structuredClone(RECORDED[path]?.body);
export const list = <T>(path: string) => (body(path) as { items: T[] }).items;
export const page = (items: unknown[], total = items.length): Answer =>
  ({ status: 200, body: { items, total, limit: 100, offset: 0 } });
export const failed = (status: number, code: string, message: string): Answer =>
  ({ status, body: { error: { code, message, details: [] } } });

const itemsOf = <T>(answers: Answers, path: string) =>
  (structuredClone(answers[path]?.body) as { items: T[] }).items;

export type Recorded = ReturnType<typeof runIn>;
function runIn(
  caseName: string,
  reference: string | null,
  answers = RECORDED,
  cases = list<Case>(`/cases${LIST}`),
) {
  const found = cases.find((c) => c.name === caseName);
  if (!found) throw new Error(`No recorded case ${caseName}`);
  const run = itemsOf<Run>(answers, `/runs?case_id=${found.id}&limit=100&offset=0`)
    .find((r) => r.archive_reference === reference);
  if (!run) throw new Error(`No recorded run ${String(reference)}`);
  const base = `/runs/${run.id}`;
  return {
    run,
    answers,
    caseId: found.id,
    caseName,
    search: `?case=${found.id}&run=${run.id}`,
    runs: `/runs?case_id=${found.id}&limit=100&offset=0`,
    revisions: `/cases/${found.id}/revisions${LIST}`,
    assessment: `${base}/assessment`,
    events: `${base}/events${LIST}`,
    artifacts: `${base}/artifacts${LIST}`,
  };
}

export const archived5 = runIn("NACA 0012 at 5 degrees", "v0.1.0/aoa5");
export const archived0 = runIn("NACA 0012 at 0 degrees", "v0.1.0/aoa0");
export const archivedFailed = runIn("NACA 0012 at 0 degrees", "v0.1.0/aoa0-failed");
export const synthetic = runIn("converged", null);
export const syntheticUnconverged = runIn("unconverged", null);
export const syntheticFailed = runIn("failed", null);
/** The two runs of the v0.3.0 acceptance, solved by the real solver. Add `withExecuted` to serve them. */
export const executed0 = runIn("0 degrees", null, EXECUTED.answers, EXECUTED.cases);
export const executed5 = runIn("5 degrees", null, EXECUTED.answers, EXECUTED.cases);
export const withExecuted: Answers = {
  ...EXECUTED.answers,
  [`/projects${LIST}`]: page([...list(`/projects${LIST}`), ...EXECUTED.projects]),
  [`/cases${LIST}`]: page([...list(`/cases${LIST}`), ...EXECUTED.cases]),
};

/** The recorded workflow, next to the archived records. Give it to `serve` as overrides. */
export const withWorkflow = (): Record<string, Override> => structuredClone({
  ...PROPOSED,
  [`/projects${LIST}`]: page([...list(`/projects${LIST}`), ...itemsOf(PROPOSED, `/projects${LIST}`)]),
  [`/cases${LIST}`]: page([...list(`/cases${LIST}`), ...itemsOf(PROPOSED, `/cases${LIST}`)]),
});
/** A recorded answer to a POST, as the API sent it. */
export const answered = (name: keyof typeof EXCHANGES): Response => {
  const { status, body, replayed } = EXCHANGES[name];
  return Response.json(body, { status, headers: replayed ? { "Idempotency-Replayed": "true" } : {} });
};
export const bodyOf = (name: keyof typeof EXCHANGES): unknown => structuredClone(EXCHANGES[name].body);

/** The key of a comparison in `serve`, and what `loadComparison` takes. The reference comes first. */
export const pairOf = (reference: Recorded, other: Recorded): `${string} ${string}` =>
  `${reference.run.id} ${other.run.id}`;
/** The API's recorded answer about an ordered pair. `note` selects a variant. */
export function compared(reference: Recorded, other: Recorded, note = ""): Comparison {
  const answer = COMPARED[pairOf(reference, other) + note];
  if (answer?.status !== 200) throw new Error("No recorded comparison of these runs in this order");
  return structuredClone(answer.body) as Comparison;
}
/** The recorded answer after a file of the other, synthetic run had been removed. */
export const EVIDENCE_REMOVED = " evidence-removed";

export const imageOf = (of: Pick<Recorded, "answers" | "artifacts">, name: string) => {
  const artifact = itemsOf<Artifact>(of.answers, of.artifacts).find((a) => a.name.endsWith(name));
  if (!artifact) throw new Error(`No recorded artifact ${name}`);
  return `/artifacts/${artifact.id}/content`;
};

type Once = Answer | "offline" | "pending" | Response | Promise<Response>;
/** A list is used from its beginning, each answer once. */
export type Override = Once | Once[];

const image = () => new Response("image", { headers: { "Content-Type": "image/png" } });
/** An answer that arrives when the test says so. */
export function later() {
  let arrive: (value: Response) => void = () => {};
  const answer = new Promise<Response>((resolve) => { arrive = resolve; });
  return {
    answer,
    send: (body: unknown, status = 200) => { arrive(Response.json(body, { status })); },
    sendImage: () => { arrive(image()); },
  };
}

export type Write = { path: string; key: string | null; body: string; init: RequestInit };
/** Every POST but a comparison, since the last `serve`: the writes, and requests to the assistant's gateway. */
export const writes: Write[] = [];

/**
 * Install the stand-in. Returns every request made, as "METHOD path". A comparison has the
 * two run IDs after its path, and is overridden by them alone, as `pairOf` writes them.
 * Any other POST has to be overridden, as "POST path". Overrides can be changed later.
 */
export function serve(overrides: Record<string, Override> = {}): string[] {
  const requests: string[] = [];
  writes.length = 0;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    let path = url.replace(/^\/api\/v1/, "");
    if (method === "POST" && path === "/comparisons") {
      const asked = JSON.parse(init?.body as string) as Record<string, string>;
      path = `${asked.reference_run_id ?? ""} ${asked.other_run_id ?? ""}`;
      requests.push(`${method} ${url} ${path}`);
    } else {
      requests.push(`${method} ${url}`);
      if (method === "POST") {
        const key = new Headers(init?.headers).get("Idempotency-Key");
        writes.push({ path, key, body: init?.body as string, init: init ?? {} });
        path = `POST ${path}`;
      }
    }
    const override = overrides[path] ?? overrides["*"];
    const answer = (Array.isArray(override) ? override.shift() : override) ?? RECORDED[path] ?? COMPARED[path];
    if (answer === "offline") return Promise.reject(new TypeError("fetch failed"));
    if (answer === "pending") return new Promise(() => {});
    if (answer instanceof Response) return Promise.resolve(answer.clone());
    if (answer instanceof Promise) return answer.then((late) => late.clone());
    if (answer) return Promise.resolve(Response.json(answer.body, { status: answer.status }));
    if (path === "/health/ready")
      return Promise.resolve(Response.json({ status: "ready", checks: { database: true } }));
    if (path.endsWith("/content"))
      return Promise.resolve(image());
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });
  return requests;
}

/** The records of one run, as the views load them. */
export const recordsOf = (of: Recorded) => pairRun("reference", of);

function pairRun(role: PairRun["role"], of: Recorded): PairRun {
  return {
    role,
    run: of.run,
    revision: itemsOf<Revision>(of.answers, of.revisions).find((r) => r.id === of.run.revision_id),
    assessment: { state: "ready", value: structuredClone(of.answers[of.assessment]?.body) as Assessment },
    artifacts: { state: "ready", value: itemsOf<Artifact>(of.answers, of.artifacts) },
  };
}

/** What the comparison's charts and fields receive, for a pair the API compared. */
export function eligible(reference: Recorded, other: Recorded): EligiblePair {
  const comparison = compared(reference, other);
  if (!isCompared(comparison)) throw new Error("The API withheld this comparison");
  return {
    request: pairOf(reference, other),
    reference: pairRun("reference", reference),
    other: pairRun("other", other),
    comparison,
  };
}
