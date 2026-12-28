// SPDX-License-Identifier: Apache-2.0
// The provider contract of docs/adr/0003-advisory-copilot.md. A provider reads one request and
// says where in it something is stated. It never sees a record and never gives a value.
import type { Parameters } from "../api/client";
import type { Choice } from "../template";

export type Field = Choice["name"];
export type Topic = "template" | "run" | "assessment" | "evidence" | "comparison";
/** UTF-16 code units of the request, the end exclusive: a value with its unit, or the name of a mesh. */
export type Span = { start: number; end: number };
export type Slots = Record<Field, Span | null>;
export type Reason = "missing" | "unit" | "ambiguous" | "unsupported" | "unsafe";
export type Envelope = {
  version: 1;
  intent: "suggest" | "clarify" | "refuse" | "explain";
  slots: Slots;
  field: Field | null;
  reason: Reason | null;
  topic: Topic | null;
};
export type Provider = {
  /** Shown to the person. */
  readonly name: string;
  /** Answers with an `Envelope` as JSON text. Whatever it answers is checked and may be refused. */
  interpret: (input: Readonly<{ version: 1; text: string }>, signal: AbortSignal) => Promise<unknown>;
};
export type Outcome =
  | { kind: "suggest"; parameters: Parameters; sources: Slots }
  | { kind: "clarify" | "refuse"; field: Field | null; reason: Reason }
  | { kind: "explain"; topic: Topic }
  | { kind: "unavailable"; cause: "timeout" | "invalid" | "offline" | "stale" };

/** Bytes of UTF-8, and milliseconds for one attempt. */
export const LIMITS = { input: 4096, output: 8192, time: 10_000 };
