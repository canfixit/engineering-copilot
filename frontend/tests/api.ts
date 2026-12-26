// SPDX-License-Identifier: Apache-2.0
// Stands in for the network. It answers with recorded API responses, or with what a test sets.
import { vi } from "vitest";

import type { Artifact, Case, Run } from "../src/api/client";
import recorded from "./data/recorded.json";

type Answer = { status: number; body: unknown };
const RECORDED = recorded as unknown as Record<string, Answer>;
const LIST = "?limit=100&offset=0";
export const body = (path: string): unknown => structuredClone(RECORDED[path]?.body);
export const list = <T>(path: string) => (body(path) as { items: T[] }).items;
export const page = (items: unknown[], total = items.length): Answer =>
  ({ status: 200, body: { items, total, limit: 100, offset: 0 } });
export const failed = (status: number, code: string, message: string): Answer =>
  ({ status, body: { error: { code, message, details: [] } } });

function runIn(caseName: string, reference: string | null) {
  const found = list<Case>(`/cases${LIST}`).find((c) => c.name === caseName);
  if (!found) throw new Error(`No recorded case ${caseName}`);
  const runs = list<Run>(`/runs?case_id=${found.id}&limit=100&offset=0`);
  const run = runs.find((r) => r.archive_reference === reference);
  if (!run) throw new Error(`No recorded run ${String(reference)}`);
  const base = `/runs/${run.id}`;
  return {
    run,
    caseId: found.id,
    search: `?case=${found.id}&run=${run.id}`,
    runs: `/runs?case_id=${found.id}&limit=100&offset=0`,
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

export const imageOf = (of: { artifacts: string }, name: string) => {
  const artifact = list<Artifact>(of.artifacts).find((a) => a.name.endsWith(name));
  if (!artifact) throw new Error(`No recorded artifact ${name}`);
  return `/artifacts/${artifact.id}/content`;
};

export type Override = Answer | "offline" | "pending" | Response;

/** Install the stand-in. Returns every request made, as "METHOD path". */
export function serve(overrides: Record<string, Override> = {}): string[] {
  const requests: string[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${url}`);
    const path = url.replace(/^\/api\/v1/, "");
    const answer = overrides[path] ?? overrides["*"] ?? RECORDED[path];
    if (answer === "offline") return Promise.reject(new TypeError("fetch failed"));
    if (answer === "pending") return new Promise(() => {});
    if (answer instanceof Response) return Promise.resolve(answer.clone());
    if (answer) return Promise.resolve(Response.json(answer.body, { status: answer.status }));
    if (path === "/health/ready")
      return Promise.resolve(Response.json({ status: "ready", checks: { database: true } }));
    if (path.endsWith("/content"))
      return Promise.resolve(new Response("image", { headers: { "Content-Type": "image/png" } }));
    return Promise.reject(new Error(`Unexpected request: ${url}`));
  });
  return requests;
}
