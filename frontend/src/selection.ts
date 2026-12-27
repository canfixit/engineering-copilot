// SPDX-License-Identifier: Apache-2.0
// What is selected is in the address, so a view can be bookmarked and reloaded.
import { useMemo, useSyncExternalStore } from "react";

export type Selection = { caseId: string | null; runId: string | null };
export type Role = "reference" | "other";
/** The address of the workbench: one inspected run, two runs to compare, and which is shown. */
export type Place = { comparing: boolean; inspected: Selection } & Record<Role, Selection>;
const CHANGED = "selectionchange-workbench";

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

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

export function show(view: "inspect" | "compare"): void {
  go((query) => {
    if (view === "compare") query.set("view", "compare");
    else query.delete("view");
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

export function usePlace(): Place {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return useMemo(() => {
    const query = new URLSearchParams(search);
    return {
      comparing: query.get("view") === "compare",
      inspected: read(query, "inspected"),
      reference: read(query, "reference"),
      other: read(query, "other"),
    };
  }, [search]);
}
