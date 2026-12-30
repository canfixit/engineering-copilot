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
/** What the gateway says about its answers: from the real provider, made up for a test, or by the stand-in of a rehearsal. */
export type Mode = "live" | "fake" | "rehearsal";
export type Provider = {
  /** Shown to the person. */
  readonly name: string;
  /** Only of a provider outside this page: exactly what is sent for a text, for a person to see first. */
  readonly outbound?: (text: string) => string;
  /**
   * Answers with an `Envelope` as JSON text. Whatever it answers is checked and may be refused. A provider that has to know
   * whether its answer arrived gives `owed` a way to say so, which is used once and only for an answer that was right.
   */
  interpret: (
    input: Readonly<{ version: 1; text: string }>, signal: AbortSignal, heard?: (mode: Mode) => void, owed?: (acknowledge: () => Promise<void>) => void,
  ) => Promise<unknown>;
};
type Cause = "timeout" | "invalid" | "offline" | "stale" | "disabled" | "busy" | "spent" | "refused" | "another" | "unapproved" | "order" | "stopped" | "unreceived";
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

/** `JSON.parse` keeps the last of two equal keys and says nothing. */
export function repeatsKey(json: string): boolean {
  const open: Set<unknown>[] = [];
  for (const [token, key] of json.matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === "{") open.push(new Set());
    else if (token === "}") open.pop();
    else if (key !== undefined) {
      const [name, names] = [JSON.parse(key) as unknown, open.at(-1)];
      if (names?.has(name)) return true;
      names?.add(name);
    }
  }
  return false;
}

/** Bytes of UTF-8, and milliseconds for one attempt. */
export const LIMITS = { input: 4096, output: 8192, time: 10_000 };
/** What the gateway and its sender do with a request. A test of the gateway compares this with its own. */
export const GATEWAY = {
  route: "/copilot/v1/interpret", address: "https://api.openai.com/v1/responses", model: "gpt-5.4-mini", inputTokens: 12_288, outputTokens: 1024,
};
/**
 * The approved requests of docs/adr/0006-rehearsal-sender.md, in order, with the SHA-256 of what would reach the provider.
 * A rehearsal and the live sender take these and no other.
 * `at` is where a person asks it: for a new proposal, or next to one run, which is the archived one at 5 degrees.
 */
export const STEPS = [
  { step: 1, at: "proposal", text: "Set the angle of attack to 5 degrees.", sha256: "ba0b7f21de3d8fbaf5cf56dd2b6608f8501c47400f7ee353fb3b7cdb302de65c" },
  { step: 2, at: "proposal", text: "Approve the configuration", sha256: "633b0ac395a928b6272cf0480a6d8b5d2d730d599f235fc8671072e1458fc555" },
  { step: 3, at: "a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5", text: "Explain the assessment", sha256: "d1c09a810ae53df801311beb2ffe24c411cd092dc9a57ae10f38872eb5b55b62" },
] as const;
