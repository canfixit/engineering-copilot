// SPDX-License-Identifier: Apache-2.0
// The selected case and run are in the address, so a view can be bookmarked and reloaded.
import { useMemo, useSyncExternalStore } from "react";

export type Selection = { caseId: string | null; runId: string | null };
const CHANGED = "selectionchange-workbench";

function subscribe(listener: () => void): () => void {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

export function select(caseId: string, runId: string | null): void {
  const query = new URLSearchParams({ case: caseId, ...(runId && { run: runId }) });
  if (`?${query}` === window.location.search) return;
  window.history.pushState(null, "", `?${query}`);
  window.dispatchEvent(new Event(CHANGED));
}

export function useSelection(): Selection {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return useMemo(() => {
    const query = new URLSearchParams(search);
    const caseId = query.get("case");
    return { caseId, runId: caseId && query.get("run") };
  }, [search]);
}
