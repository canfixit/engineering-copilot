// SPDX-License-Identifier: Apache-2.0
// What is selected is in the address, so a view can be bookmarked and reloaded.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

export type Selection = { caseId: string | null; runId: string | null };
export type Role = "reference" | "other";
export type View = "inspect" | "compare" | "review";
/** One path down the workflow. A step is only ever known below the one before it. */
export type Steps = {
  projectId: string | null;
  caseId: string | null;
  proposalId: string | null;
  executionId: string | null;
};
/** The address of the workbench: one inspected run, two runs to compare, the steps of the workflow, and which is shown. */
export type Place = { view: View; inspected: Selection; steps: Steps } & Record<Role, Selection>;
const CHANGED = "selectionchange-workbench";

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

const VIEWS: View[] = ["inspect", "compare", "review"];
const NAMES = {
  inspected: ["case", "run"],
  reference: ["reference_case", "reference"],
  other: ["other_case", "other"],
} as const;

function read(query: URLSearchParams, of: keyof typeof NAMES): Selection {
  const [caseName, runName] = NAMES[of];
  const caseId = query.get(caseName) || null;
  return { caseId, runId: caseId && (query.get(runName) || null) };
}

function write(query: URLSearchParams, of: keyof typeof NAMES, { caseId, runId }: Selection): void {
  const [caseName, runName] = NAMES[of];
  for (const [name, value] of [[caseName, caseId], [runName, caseId && runId]] as const) {
    if (value) query.set(name, value);
    else query.delete(name);
  }
}

const STEPS = [
  ["projectId", "project"],
  ["caseId", "workflow_case"],
  ["proposalId", "proposal"],
  ["executionId", "execution"],
] as const;

/** Up to the first step that is missing. Whatever comes after it belongs to nothing. */
function path(value: (step: keyof Steps, name: string) => string | null | undefined): Steps {
  const steps: Steps = { projectId: null, caseId: null, proposalId: null, executionId: null };
  for (const [step, name] of STEPS) {
    steps[step] = value(step, name) || null;
    if (steps[step] === null) break;
  }
  return steps;
}

function go(change: (query: URLSearchParams) => void): void {
  const query = new URLSearchParams(window.location.search);
  change(query);
  const search = query.size > 0 ? `?${query}` : "";
  if (search === window.location.search) return;
  window.history.pushState(null, "", search || window.location.pathname);
  window.dispatchEvent(new Event(CHANGED));
}

/** Inspect one case or run. A chosen pair stays in the address. */
export function select(caseId: string, runId: string | null): void {
  go((query) => {
    query.delete("view");
    write(query, "inspected", { caseId, runId });
  });
}

export function show(view: View): void {
  go((query) => {
    if (view === "inspect") query.delete("view");
    else query.set("view", view);
  });
}

/**
 * Go to one step of the workflow. Give the whole path to it: every step that is left out is
 * cleared, so nothing of another project, case or proposal can stay selected.
 */
export function review(steps: Partial<Steps>): void {
  go((query) => {
    query.set("view", "review");
    const chosen = path((step) => steps[step]);
    for (const [step, name] of STEPS) {
      const value = chosen[step];
      if (value) query.set(name, value);
      else query.delete(name);
    }
  });
}

export function choose(role: Role, choice: Selection): void {
  go((query) => { write(query, role, choice); });
}

export function swap(): void {
  go((query) => {
    const [reference, other] = [read(query, "reference"), read(query, "other")];
    write(query, "reference", other);
    write(query, "other", reference);
  });
}

/** Grows with every change of the address, so that leaving and coming back is not the same as staying. */
export function useMoves(): number {
  const [moves, setMoves] = useState(0);
  useEffect(() => subscribe(() => { setMoves((n) => n + 1); }), []);
  return moves;
}

export function usePlace(): Place {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return useMemo(() => {
    const query = new URLSearchParams(search);
    return {
      view: VIEWS.find((view) => view === query.get("view")) ?? "inspect",
      inspected: read(query, "inspected"),
      reference: read(query, "reference"),
      other: read(query, "other"),
      steps: path((_, name) => query.get(name)),
    };
  }, [search]);
}
