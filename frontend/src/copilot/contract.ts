// SPDX-License-Identifier: Apache-2.0
// The provider contract of docs/adr/0003-advisory-copilot.md. A provider reads one request and
// says where in it something is stated. It never sees a record and never gives a value.
// docs/adr/0005-responses-gateway.md adds what a provider outside this page needs.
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
/** What the gateway says about its answers: from the real provider, or made up for a test. */
export type Mode = "live" | "fake";
export type Provider = {
  /** Shown to the person. */
  readonly name: string;
  /** Only of a provider outside this page: exactly what is sent for a text, for a person to see first. */
  readonly outbound?: (text: string) => string;
  /** Answers with an `Envelope` as JSON text. Whatever it answers is checked and may be refused. */
  interpret: (input: Readonly<{ version: 1; text: string }>, signal: AbortSignal, heard?: (mode: Mode) => void) => Promise<unknown>;
};
type Cause = "timeout" | "invalid" | "offline" | "stale" | "disabled" | "busy" | "spent" | "refused";
export type Outcome =
  | { kind: "suggest"; parameters: Parameters; sources: Slots }
  | { kind: "clarify" | "refuse"; field: Field | null; reason: Reason }
  | { kind: "explain"; topic: Topic }
  | { kind: "unavailable"; cause: Cause };

/** Why a provider has no answer, as one of the causes that this page has words for. */
export class Unavailable extends Error {
  readonly why: Cause;
  constructor(why: Cause) { super(why); this.why = why; }
}

/** Bytes of UTF-8, and milliseconds for one attempt. */
export const LIMITS = { input: 4096, output: 8192, time: 10_000 };
/** What the gateway does with a request. A test of the gateway compares this with its own. */
export const GATEWAY = { route: "/copilot/v1/interpret", model: "gpt-5.4-mini", inputTokens: 12_288, outputTokens: 1024 };
