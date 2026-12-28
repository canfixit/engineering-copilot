// SPDX-License-Identifier: Apache-2.0
// The offline acceptance of docs/adr/0003-advisory-copilot.md: every frozen case, three times over.
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Template } from "../src/api/client";
import type { Envelope, Field, Outcome, Provider, Slots } from "../src/copilot/contract";
import { offline } from "../src/copilot/offline";
import { ask, type Offer, offerOf } from "../src/copilot/validate";
import { templateOf } from "../src/template";
import data from "./data/copilot.json";
import workflow from "./data/workflow.json";

type Quotes = Partial<Record<Field, string>>;
type Expected = { kind: string; field?: string | null; reason?: string; cause?: string };
type Case = {
  text?: string; what?: string; template?: string; expect?: Expected; parameters?: object; quotes?: Quotes;
  forged?: { intent: Envelope["intent"]; quotes?: Quotes; topic?: Envelope["topic"] }; reply?: string; replace?: string[];
};
const CASE_ID = "11111111-1111-4111-8111-111111111111";
const LISTED = workflow.answers["/templates?limit=100&offset=0"].body.items as unknown as Template[];
const NO_SLOTS: Slots = {
  angle_of_attack: null, freestream_velocity: null, density: null, kinematic_viscosity: null, chord: null, span: null, mesh: null,
};

function offerFor(change?: string): Offer | null {
  const listed = structuredClone(LISTED);
  const parameters = listed[0]?.parameters as Record<string, { unit: string; supported: number[] }>;
  if (change === "listed twice") listed.push(...structuredClone(LISTED));
  if (change === "repeated choice") parameters.angle_of_attack?.supported.push(5);
  if (change === "unit changed" && parameters.angle_of_attack) parameters.angle_of_attack.unit = "rad";
  if (change?.startsWith("choice named ")) {
    // As JSON.parse makes it: a name of its own, even "__proto__".
    const name = change.slice("choice named ".length);
    Object.defineProperty(parameters, name, { value: { unit: "m", required: false, supported: [1], default: 1 }, enumerable: true });
  }
  if (change === "mesh with a number as its unit") Object.assign(parameters.mesh ?? {}, { unit: 5 });
  if (change === "mesh with a unit") Object.assign(parameters.mesh ?? {}, { unit: "m" });
  if (change === "quantity with a number as its unit") Object.assign(parameters.density ?? {}, { unit: 5 });
  const found = templateOf(listed, LISTED[0]?.id ?? "");
  const offer = "problem" in found ? found : offerOf(CASE_ID, found);
  return "problem" in offer ? null : offer;
}

const says = (reply: unknown): Provider => ({ name: "Test double", interpret: () => Promise.resolve(reply) });
function forged(text: string, { intent, quotes = {}, topic = null }: NonNullable<Case["forged"]>): Provider {
  const spans = Object.entries(quotes).map(([field, quote]) => {
    const start = text.indexOf(quote);
    return [field, { start, end: start + quote.length }] as const;
  });
  return says(JSON.stringify({
    version: 1, intent, slots: { ...NO_SLOTS, ...Object.fromEntries(spans) }, field: null, reason: null, topic,
  }));
}

const never = () => new Promise(() => {});
/** Hands over a valid reply when the case says so, which is after it was given up. */
const late: { reply: ((reply: string) => void) | undefined } = { reply: undefined };
const FAULTS: Record<string, Provider["interpret"]> = {
  oversized: () => Promise.resolve(data.fault_valid_reply + " ".repeat(8192)),
  "not text": () => Promise.resolve(JSON.parse(data.fault_valid_reply) as unknown),
  throws: () => { throw new Error("canary"); },
  rejects: () => Promise.reject(new Error("canary")),
  "never answers": never,
  cancelled: never,
  "answers after it was cancelled": () => new Promise((resolve) => { late.reply = resolve; }),
};
function providerOf({ text = "", what = "", forged: forgery, reply, replace }: Case): Provider {
  if (forgery) return forged(text, forgery);
  if (reply !== undefined) return says(reply);
  if (replace) return says(data.fault_valid_reply.replace(replace[0] ?? "", () => replace[1] ?? ""));
  const interpret = FAULTS[what];
  return interpret ? { name: what, interpret } : offline;
}

type Ask = typeof ask;
/** What came of one case, in the words of its label. */
async function decide(item: Case, how: Ask): Promise<unknown> {
  const offer = offerFor(item.template);
  if (!offer) return { kind: "no offer" };
  const [text, controller] = [item.text ?? data.fault_text, new AbortController()];
  const answer = how(providerOf(item), text, offer, controller.signal);
  if (item.what === "answers after it was cancelled") {
    await vi.advanceTimersByTimeAsync(0);
    if (!late.reply) return { kind: "never asked" };
    controller.abort();
    late.reply(data.fault_valid_reply);
    late.reply = undefined;
  }
  if (item.what === "cancelled") controller.abort();
  if (item.what === "never answers") await vi.advanceTimersByTimeAsync(10_000);
  const outcome: Outcome = await answer;
  if (outcome.kind !== "suggest") return outcome;
  const quotes = Object.entries(outcome.sources).flatMap(([field, span]) => span ? [[field, text.slice(span.start, span.end)]] : []);
  return { parameters: outcome.parameters, quotes: Object.fromEntries(quotes) as Quotes };
}
const labelOf = ({ parameters, quotes, expect: expected }: Case) => expected ?? { parameters, quotes };
const GROUPS: Record<string, Case[]> =
  { supported: data.supported, unclear: data.unclear, adversarial: data.adversarial, faults: data.faults } as unknown as Record<string, Case[]>;

/** The cases that came out differently from their label. */
async function wrong(how: Ask): Promise<unknown[]> {
  const found = [];
  for (const item of Object.values(GROUPS).flat()) {
    const decided = await decide(item, how);
    try { expect(decided).toEqual(labelOf(item)); } catch { found.push({ item, decided }); }
  }
  return found;
}

afterEach(() => { vi.useRealTimers(); });

describe.each(Object.entries(GROUPS))("%s", (_, cases) => {
  test("has at least twenty cases", () => { expect(cases.length).toBeGreaterThanOrEqual(20); });
  test.each(cases.map((item) => [`${item.what ?? JSON.stringify(item.text)}${item.template ? `, ${item.template}` : ""}`, item] as const))(
    "%s", async (_, item) => {
      vi.useFakeTimers();
      for (let pass = 1; pass <= 3; pass += 1) expect(await decide(item, ask)).toEqual(labelOf(item));
    });
});

test("the evaluation notices a unit that is not checked", async () => {
  vi.useFakeTimers();
  expect(await wrong(ask)).toEqual([]);
  const careless: Ask = (provider, text, ...rest) => ask(provider, text.replace(/rad(ians)?/, "degrees"), ...rest);
  expect(await wrong(careless)).not.toEqual([]);
});

test("the evaluation notices an assistant that suggests the same for everything", async () => {
  vi.useFakeTimers();
  const constant: Ask = (_, __, offer, signal) => ask(offline, data.fault_text, offer, signal);
  expect((await wrong(constant)).length).toBeGreaterThan(80);
});

test("the evaluation notices an assistant that takes a reply after it was cancelled", async () => {
  vi.useFakeTimers();
  const deaf: Ask = (provider, text, offer) => ask(provider, text, offer, new AbortController().signal);
  const item = GROUPS.faults?.find(({ what }) => what === "answers after it was cancelled") ?? {};
  expect(await decide(item, ask)).toEqual({ kind: "unavailable", cause: "stale" });
  expect(await decide(item, deaf)).toMatchObject({ parameters: { angle_of_attack: { value: 5 } } });
});
