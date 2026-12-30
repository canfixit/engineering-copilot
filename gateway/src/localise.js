// SPDX-License-Identifier: Apache-2.0
import { quantity, UNITS } from "/frontend/src/copilot/grammar.ts";
import { decoded, envelopeOf, FIELDS, has, LIMITS } from "./contract.js";

// String indices and lengths are UTF-16 code units. Search again one unit later
// so that even overlapping occurrences count as ambiguous.
export function localise(text, fragments) {
  const slots = {};
  const spans = [];
  for (const name of FIELDS) {
    const fragment = fragments[name];
    slots[name] = null;
    if (fragment === null) continue;
    if (!has(fragment, ["quote"]) || typeof fragment.quote !== "string") return { issue: "missing_quote" };
    const { quote } = fragment;
    if (!quote.length) return { issue: "empty_quote" };
    if (Buffer.byteLength(quote) > LIMITS.text || !quote.isWellFormed()) return { issue: "quote_boundary" };
    const start = text.indexOf(quote);
    if (start < 0) return { issue: "quote_absent" };
    if (text.indexOf(quote, start + 1) >= 0) return { issue: "quote_ambiguous" };
    const end = start + quote.length;
    if (spans.some((other) => start < other.end && end > other.start)) return { issue: "quote_overlap" };
    slots[name] = { start, end };
    spans.push({ start, end, name, quote });
  }
  for (const { start, end, name, quote } of spans) {
    const before = text.slice(0, start);
    if (/[\p{L}\p{N}_+.−–-]$|\d,$|\b(?:minus|negative|plus)\s+$/iu.test(before) ||
        /^[\p{L}\p{N}_^/°⁻·*%]/u.test(text.slice(end))) return { issue: "quote_boundary" };
    if (name === "mesh" ? !/^[a-z][\w-]*$/i.test(quote) : quantity(quote)?.unit !== UNITS[name])
      return { issue: "invalid_quantity" };
  }
  return { slots };
}

export function reconstruct(answer, text, diagnostic) {
  if (Buffer.byteLength(answer) > LIMITS.envelope) return undefined;
  const value = decoded(answer);
  if (!has(value, ["version", "intent", "slots", "field", "reason", "topic"]) || !has(value.slots, FIELDS)) return undefined;
  // The sole unquoted number is the version. Do not round it by reserialising first.
  const numbers = answer.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/[-\d][-+.\dEe]*/g);
  if (numbers?.length !== 1 || numbers[0] !== "1") return undefined;
  const { slots, issue } = localise(text, value.slots);
  if (issue) {
    diagnostic.issue = issue;
    return undefined;
  }
  return envelopeOf(JSON.stringify({ ...value, slots }), text, diagnostic);
}
