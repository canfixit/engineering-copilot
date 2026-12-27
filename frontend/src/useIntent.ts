// SPDX-License-Identifier: Apache-2.0
// One intent of a person to change a record, from the first click to a certain outcome.
import { createContext, useContext, useSyncExternalStore } from "react";

import { type Answered, ApiError, isUncertain, type Sending } from "./api/client";

type Send<B, T> = (body: B, sending: Sending) => Promise<Answered<T>>;
/** Fixed when a person submits. A repetition sends exactly this again. */
export type Request<B, T> = {
  readonly key: string;
  readonly body: B;
  readonly send: Send<B, T>;
  /** The records that were already there, so that a new one can be told from them. */
  readonly known: readonly string[];
};
export type Intent<B, T> =
  | { state: "idle" }
  | { state: "pending"; request: Request<B, T> }
  /** It may or may not have been recorded. Only the same request may follow. */
  | { state: "unknown"; request: Request<B, T>; error: ApiError }
  /** Nothing was recorded. */
  | { state: "refused"; request: Request<B, T>; error: ApiError }
  | { state: "done"; request: Request<B, T>; value: T; replayed: boolean };
/** `completed` counts what was recorded, so that a form can start again empty after each. */
type Entry<B, T> = { intent: Intent<B, T>; completed: number };

const NOTHING: Entry<unknown, unknown> = { intent: { state: "idle" }, completed: 0 };

/** Outlives the forms: someone who goes elsewhere and comes back still finds the outcome. */
export function createIntents() {
  const entries = new Map<string, Entry<unknown, unknown>>();
  const listeners = new Set<() => void>();
  let settled = 0;
  const write = (scope: string, intent: Intent<unknown, unknown>) => {
    const completed = (entries.get(scope)?.completed ?? 0) + (intent.state === "done" ? 1 : 0);
    entries.set(scope, { intent, completed });
    if (intent.state !== "pending") settled += 1;
    listeners.forEach((notify) => { notify(); });
  };
  return {
    read: (scope: string): Entry<unknown, unknown> => entries.get(scope) ?? NOTHING,
    write,
    /** Grows with every outcome. The records have to be read again then, whatever it was. */
    settled: () => settled,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
export const IntentsContext = createContext(createIntents());

export function useSettled(): number {
  const { subscribe, settled } = useContext(IntentsContext);
  return useSyncExternalStore(subscribe, settled);
}

// Answers of the API's own transaction. It looks for the key first, so with one of these the
// earlier, lost request was not recorded either. A proxy that refuses knows nothing about it.
const DECISIVE = new Set([404, 409, 422]);
const isRefusal = (error: ApiError, lostBefore: boolean) =>
  !isUncertain(error) &&
  (!lostBefore || (DECISIVE.has(error.status ?? 0) && !error.code.startsWith("http_")));

/**
 * `scope` names what an intent is about. Actions that exclude each other, such as approving and
 * rejecting one proposal, have to share a scope: one intent at a time is possible in each.
 *
 * `onDone` is called only if the address has not changed since the request was sent.
 */
export function useIntent<B extends object, T>(scope: string, onDone: (value: T) => void) {
  const store = useContext(IntentsContext);
  const { intent, completed } = useSyncExternalStore(store.subscribe, () => store.read(scope)) as Entry<B, T>;
  const current = () => (store.read(scope) as Entry<B, T>).intent;
  const write = (next: Intent<B, T>) => { store.write(scope, next as Intent<unknown, unknown>); };

  const attempt = async (request: Request<B, T>, lostBefore: boolean) => {
    const from = window.location.search;
    write({ state: "pending", request });
    let answer: Answered<T>;
    try {
      // Nothing aborts it. The API could have recorded it all the same.
      const { signal } = new AbortController();
      answer = await request.send(request.body, { key: request.key, signal });
    } catch (cause) {
      const error = cause instanceof ApiError ? cause : new ApiError("unexpected_error", String(cause));
      write({ state: isRefusal(error, lostBefore) ? "refused" : "unknown", request, error });
      return;
    }
    write({ state: "done", request, ...answer });
    if (window.location.search === from) onDone(answer.value);
  };

  return {
    intent,
    completed,
    /** A new intent, with a key of its own. Ignored while the outcome of another is open. */
    submit: (send: Send<B, T>, body: B, known: readonly string[] = []) => {
      const { state } = current();
      if (state === "pending" || state === "unknown") return;
      void attempt({ key: crypto.randomUUID(), body: structuredClone(body), send, known }, false);
    },
    /** The identical request, after its outcome was lost. */
    repeat: () => {
      const now = current();
      if (now.state === "unknown") void attempt(now.request, true);
    },
    /** Stop following a lost request, after looking at the records. This does not undo it. */
    dismiss: () => {
      if (current().state === "unknown") write({ state: "idle" });
    },
  };
}
