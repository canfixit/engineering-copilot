// SPDX-License-Identifier: Apache-2.0
// Version 1 of the provider contract in frontend/src/copilot/contract.ts, and the limits of
// docs/adr/0005-responses-gateway.md. Tests compare both with the workbench's own.

import { PLAN } from "./plan.js";

export const ROUTE = "/copilot/v1/interpret";
export const FIELDS = ["angle_of_attack", "freestream_velocity", "density", "kinematic_viscosity", "chord", "span", "mesh"];
export const INTENTS = ["suggest", "clarify", "refuse", "explain"];
export const REASONS = ["missing", "unit", "ambiguous", "unsupported", "unsafe"];
export const TOPICS = ["template", "run", "assessment", "evidence", "comparison"];

/** Bytes, milliseconds for one attempt with everything in it, and attempts until a restart. */
export const LIMITS = {
  text: 4096,
  body: 25_000, // JSON can write each byte of the text as six.
  envelope: 8192,
  response: 65_536,
  time: 9_000, // The page gives up after 10 seconds, and should hear why before that.
  attempts: 200,
};

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** `JSON.parse` keeps the last of two equal keys and says nothing. */
function repeatsKey(json) {
  const open = [];
  for (const [token, key] of json.matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === "{") open.push(new Set());
    else if (token === "}") open.pop();
    else if (key !== undefined) {
      const [name, names] = [JSON.parse(key), open.at(-1)];
      if (names.has(name)) return true;
      names.add(name);
    }
  }
  return false;
}

/** The value of strict JSON, or undefined. */
export function decoded(json) {
  try {
    const text = typeof json === "string" ? json : utf8.decode(json);
    const value = JSON.parse(text);
    return repeatsKey(text) ? undefined : value;
  } catch {
    return undefined;
  }
}

/** Whether this is an object with exactly these keys. */
export const has = (value, keys) => typeof value === "object" && value !== null && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

/** The text of a request, or undefined if it is not one that the workbench would send. */
export function textOf(body) {
  const request = decoded(body);
  if (!has(request, ["version", "text"]) || request.version !== 1) return undefined;
  const { text } = request;
  return typeof text === "string" && text.trim() !== "" && Buffer.byteLength(text) <= LIMITS.text &&
    !text.includes("\0") && text.isWellFormed() ? text : undefined;
}

/**
 * The approved request, null if this is not one, or undefined if it does not even look like it. A live one has to
 * say so, because the page of a rehearsal tells a person that nothing is sent to OpenAI.
 */
export function approvedIn(body, live = false) {
  const request = decoded(body);
  if (!has(request, ["version", "text", "step", "sha256", ...(live ? ["mode"] : [])]) || request.version !== 1) return undefined;
  if (live && request.mode !== "live") return undefined;
  return PLAN.find(({ step, text, sha256 }) => step === request.step && text === request.text && sha256 === request.sha256) ?? null;
}

/** Whether this has the form of a receipt, which the sender makes for one answer. */
export const isReceipt = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

/** What the page acknowledges, null if it is no approved step, or undefined if this is no acknowledgement. */
export function receiptIn(body) {
  const request = decoded(body);
  if (!has(request, ["version", "step", "sha256", "receipt"]) || request.version !== 1 || !isReceipt(request.receipt)) return undefined;
  const { step, sha256, receipt } = request;
  return PLAN.some((one) => one.step === step && one.sha256 === sha256) ? { step, sha256, receipt } : null;
}

/**
 * The envelope in `reply`, or undefined unless it is an exact answer about `text`. It is built
 * again from known names and checked positions, so nothing else that was sent can be in it.
 */
export function envelopeOf(reply, text, diagnostic = {}) {
  const badPosition = () => { diagnostic.issue = "parameter_position"; return undefined; };
  if (typeof reply !== "string" || Buffer.byteLength(reply) > LIMITS.envelope) return undefined;
  // `JSON.parse` rounds, so only plain digits are taken.
  const numbers = reply.replace(/"(?:[^"\\]|\\.)*"/g, "").match(/[-\d][-+.\dEe]*/g) ?? [];
  const plainNumbers = numbers.every((number) => /^(?:0|[1-9]\d{0,8})$/.test(number));
  const value = decoded(reply);
  if (!has(value, ["version", "intent", "slots", "field", "reason", "topic"]) || !has(value.slots, FIELDS)) return undefined;
  const { version, intent, field, reason, topic } = value;
  const oneOf = (names, name) => name === null || names.includes(name);
  if (version !== 1 || !INTENTS.includes(intent) || !oneOf(FIELDS, field) || !oneOf(REASONS, reason) || !oneOf(TOPICS, topic)) return undefined;

  const slots = {}, spans = [];
  for (const name of FIELDS) {
    const span = value.slots[name];
    slots[name] = null;
    if (span === null) continue;
    if (!has(span, ["start", "end"])) return undefined;
    const { start, end } = span;
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined;
    if (start < 0 || start >= end || end > text.length) return badPosition();
    // Positions are UTF-16 code units, and one between the two halves of a character is none.
    if (!text.slice(0, start).isWellFormed() || !text.slice(0, end).isWellFormed()) return badPosition();
    slots[name] = { start, end };
    spans.push(slots[name]);
  }
  spans.sort((a, b) => a.start - b.start);
  if (spans.some(({ start }, i) => i > 0 && start < spans[i - 1].end)) return badPosition();

  // Only a suggestion has spans, only an explanation a topic, and only the others a reason.
  const asks = intent === "clarify" || intent === "refuse";
  const exact = (spans.length > 0) === (intent === "suggest") && (topic !== null) === (intent === "explain") &&
    (reason !== null) === asks && (field === null || asks);
  return plainNumbers && exact ? { version, intent, slots, field, reason, topic } : undefined;
}
