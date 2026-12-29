// SPDX-License-Identifier: Apache-2.0
// Asks a provider, and trusts none: its answer counts only if it is exactly what the request says
// when it is read here, and if every value in it is one that the API's template offers.
import type { Parameters } from "../api/client";
import { isSha256, same } from "../shape";
import { type Choice, chosenIn, identityOf, parametersOf, type Refused, type Understood } from "../template";
import { LIMITS, type Mode, type Outcome, type Provider, Unavailable } from "./contract";
import { decimal, quantity, read, UNITS } from "./grammar";

/** What a suggestion can be made for. `pin` is equal only while the case, the template and every choice are. */
export type Offer = Understood & { pin: string };

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why a request is not read at all. */
export function requestProblem(text: string): string | undefined {
  if (text.trim() === "") return "Write a request first.";
  const size = bytes(text);
  if (size > LIMITS.input) return `Use at most ${LIMITS.input} bytes. This has ${size}.`;
  if (text.includes("\0") || /\p{Surrogate}/u.test(text)) return "Remove the characters that are not text.";
  return undefined;
}

/** The template's hash covers its files but not its choices, so all of them are part of the pin. */
export function offerOf(caseId: string, { template, choices }: Understood): Offer | Refused {
  const usable = template.version.trim() !== "" && isSha256(template.definition_sha256) &&
    choices.every(({ name, unit, supported, fallback }) =>
      unit === UNITS[name] && new Set(supported).size === supported.length &&
      (fallback === undefined || supported.includes(fallback)));
  if (!usable) return { problem: "The assistant does not understand the choices of this template. The form still offers them." };
  return { template, choices, pin: JSON.stringify([caseId, identityOf({ template, choices })]) };
}

/** `JSON.parse` keeps the last of two equal keys and says nothing. */
function repeatsKey(json: string): boolean {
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

/** `JSON.parse` rounds, so 9.0000000000000001 would become the integer 9. Only plain digits are taken. */
function hasOtherNumber(json: string): boolean {
  const numbers = json.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/[-\d][-+.\dEe]*/g) ?? [];
  return !numbers.every((number) => /^(?:0|[1-9]\d{0,8})$/.test(number));
}

function decoded(reply: unknown): unknown {
  if (typeof reply !== "string" || bytes(reply) > LIMITS.output) return undefined;
  try {
    return repeatsKey(reply) || hasOtherNumber(reply) ? undefined : JSON.parse(reply);
  } catch {
    return undefined;
  }
}

/** The position of what is written in the API's list. Equal to the last digit, and in its unit. */
function indexIn({ unit, supported }: Choice, written: string): number {
  if (unit === undefined) return supported.indexOf(written);
  const stated = quantity(written);
  return stated?.unit === unit ? supported.findIndex((value) => decimal(String(value)) === stated.value) : -1;
}

/** For the fields of the form, which hold positions: every choice, with "" for one that is not stated. */
export function transferOf(choices: Choice[], parameters: Parameters): Record<string, string> | null {
  const chosen = chosenIn(choices, parameters);
  // Going back shows whatever has no position: another value, another unit or another field.
  if (!same(parametersOf(choices, chosen), parameters)) return null;
  return Object.fromEntries(choices.map(({ name }) => [name, chosen[name] ?? ""]));
}

function outcomeOf(text: string, reply: unknown, offer: Offer | null): Outcome {
  // Read again here. Comparing the whole envelope covers its keys, types, spans, field, reason and topic.
  const own = read(text);
  const { intent, slots, field, reason, topic } = own;
  if (!same(decoded(reply), own)) return { kind: "unavailable", cause: "invalid" };
  if (topic) return { kind: "explain", topic };
  if (reason && (intent === "clarify" || intent === "refuse")) return { kind: intent, field, reason };
  if (!offer) return { kind: "refuse", field: null, reason: "unsupported" };
  const { choices } = offer;
  const chosen: Record<string, string> = {};
  for (const choice of choices) {
    const span = slots[choice.name];
    if (!span) continue;
    const index = indexIn(choice, text.slice(span.start, span.end));
    if (index < 0) return { kind: "refuse", field: choice.name, reason: "unsupported" };
    chosen[choice.name] = String(index);
  }
  const parameters = parametersOf(choices, chosen);
  return same(transferOf(choices, parameters), { ...Object.fromEntries(choices.map(({ name }) => [name, ""])), ...chosen })
    ? { kind: "suggest", parameters, sources: slots } : { kind: "unavailable", cause: "invalid" };
}

/**
 * One attempt. Without an offer only questions about records count. Never rejects, never tries again, and never repeats
 * what a provider says about a failure. `heard` learns what kind of answer it is, unless the attempt was given up. A right
 * answer counts only once it was acknowledged, if the provider wants that.
 */
export function ask(
  provider: Provider | null, text: string, offer: Offer | null, signal: AbortSignal, heard: (mode: Mode) => void = () => {},
): Promise<Outcome> {
  if (requestProblem(text) !== undefined) return Promise.resolve({ kind: "refuse", field: null, reason: "unsupported" });
  if (!provider) return Promise.resolve({ kind: "unavailable", cause: "offline" });
  return new Promise((resolve) => {
    const controller = new AbortController();
    const end = (outcome: Outcome) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      controller.abort();
      resolve(outcome);
    };
    const cancel = () => { end({ kind: "unavailable", cause: "stale" }); };
    const timer = setTimeout(() => { end({ kind: "unavailable", cause: "timeout" }); }, LIMITS.time);
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener("abort", cancel);
    let acknowledge = () => Promise.resolve();
    // Only the words of the request go to a provider.
    void Promise.resolve()
      .then(() => provider.interpret(Object.freeze({ version: 1, text }), controller.signal, (mode) => {
        if (!controller.signal.aborted) heard(mode);
      }, (owed) => { acknowledge = owed; }))
      .then(async (reply) => {
        const outcome = outcomeOf(text, reply, offer);
        // Not for an answer that is wrong, or that nobody waits for any more.
        if (outcome.kind !== "unavailable" && !controller.signal.aborted) await acknowledge();
        end(outcome);
      })
      .catch((error: unknown) => { end({ kind: "unavailable", cause: error instanceof Unavailable ? error.why : "offline" }); });
  });
}
