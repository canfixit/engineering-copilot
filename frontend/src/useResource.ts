// SPDX-License-Identifier: Apache-2.0
import { createContext, useContext, useEffect, useState } from "react";

import { ApiError } from "./api/client";

export type Resource<T> =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; error: ApiError }
  | { state: "ready"; value: T };

/** Changes when the person asks for current data. */
export const RefreshContext = createContext({ version: 0, refresh: () => {} });

export type Loader<T, Id extends string = string> = (id: Id, signal: AbortSignal) => Promise<T>;

/**
 * Load one record by ID. `load` must be a module-level function.
 *
 * A result is kept with the ID it belongs to, so the values of one run can never appear
 * under the name of another while the next one loads.
 */
export function useResource<T, Id extends string = string>(load: Loader<T, Id>, id: Id | null): Resource<T> {
  const { version } = useContext(RefreshContext);
  const [settled, setSettled] = useState<{ load: Loader<T, Id>; id: Id; result: Resource<T> }>();

  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    const settle = (result: Resource<T>) => {
      if (!controller.signal.aborted) setSettled({ load, id, result });
    };
    load(id, controller.signal).then(
      (value) => { settle({ state: "ready", value }); },
      (error: unknown) => {
        settle({
          state: "error",
          error: error instanceof ApiError ? error : new ApiError("unexpected_error", String(error)),
        });
      },
    );
    return () => { controller.abort(); };
  }, [load, id, version]);

  if (id === null) return { state: "idle" };
  if (settled?.load === load && settled.id === id) return settled.result;
  return { state: "loading" };
}
