// SPDX-License-Identifier: Apache-2.0
// Only a complete, exact envelope of version 1 is passed on. Everything else is one fixed error.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { envelopeOf, LIMITS, ROUTE } from "../src/contract.js";
import { INPUT_TOKENS, OUTPUT_TOKENS } from "../src/openai.js";
import { code, completed, wire, envelope, KEY, reply, slots, start, TEXT } from "./support.js";

const CANARY = "canary-upstream-text";
const FRONTEND = process.env.FRONTEND ?? "/frontend";
const plain = wire();
const without = (name) => Object.fromEntries(Object.entries(plain).filter(([key]) => key !== name));
const message = (content, of = {}) => ({ output: [{ type: "message", role: "assistant", status: "completed", content, ...of }] });
const output = (text) => ({ type: "output_text", text, annotations: [] });
const good = output(JSON.stringify(plain));

/** Each is asked once, on its own gateway, and must give this code, one attempt and no word from upstream. */
async function fails(t, cases, status, expected, text = TEXT) {
  for (const [name, answer] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const gateway = await start(t, answer);
      const got = await gateway.ask(text);
      assert.deepEqual([got.status, code(got)], [status, expected]);
      assert.equal(gateway.sent.length, 1);
      const seen = JSON.stringify([got, gateway.logs]);
      for (const secret of [KEY, CANARY, text]) assert.ok(!seen.includes(secret), secret);
    });
  }
}
const texts = (of) => Object.fromEntries(Object.entries(of).map(([name, text]) => [name, reply(completed(text))]));
const envelopes = (of, source = TEXT) => texts(Object.fromEntries(Object.entries(of).map(([name, value]) => {
  // Keep exercising the original span validator independently of the new wire rejection.
  assert.equal(envelopeOf(JSON.stringify(value), source), undefined, name);
  return [name, JSON.stringify(value)];
})));

test("malformed text is refused", (t) => fails(t, texts({
  "not JSON": CANARY, empty: "", fenced: `\`\`\`json\n${JSON.stringify(plain)}\n\`\`\``, "text after it": `${JSON.stringify(plain)} ${CANARY}`,
  "two of them": JSON.stringify(plain).repeat(2), "over 8 KiB": JSON.stringify(plain) + " ".repeat(8192), list: "[]", null: "null",
  "repeated key": JSON.stringify(plain).replace('"version":1', '"version":1,"version":1'),
  "repeated key, spelled differently": JSON.stringify(plain).replace('"version":1', '"version":1,"\\u0076ersion":1'),
  "repeated key in a slot": JSON.stringify(plain).replace('"quote":', '"quote":"5 degrees","quote":'),
  "number that would be rounded": JSON.stringify(plain).replace("1", "1.0000000000000000001"),
  "number with a fraction": JSON.stringify(plain).replace("1", "1.0"),
}), 502, "invalid_reply"));

test("an envelope that is not exact is refused", (t) => fails(t, envelopes({
  "unknown key": { ...plain, note: CANARY }, "unknown slot": envelope({ slots: { ...plain.slots, area: null } }),
  "unknown key in a span": envelope({ slots: slots({ chord: { start: 0, end: 1, value: 5 } }) }),
  "no slots": without("slots"), "no topic": without("topic"), "slot left out": envelope({ slots: { angle_of_attack: { start: 27, end: 36 } } }),
  "version 2": envelope({ version: 2 }), "version as text": envelope({ version: "1" }), "unknown intent": envelope({ intent: CANARY }),
  "intent from the prototype": envelope({ intent: "constructor" }), "unknown field": envelope({ intent: "clarify", slots: slots(), reason: "unit", field: "area" }),
  "text as a position": envelope({ slots: slots({ chord: { start: "0", end: 1 } }) }), "list as a span": envelope({ slots: slots({ chord: [0, 1] }) }),
  "negative start": envelope({ slots: slots({ chord: { start: -1, end: 1 } }) }), "empty span": envelope({ slots: slots({ chord: { start: 3, end: 3 } }) }),
  "end past the text": envelope({ slots: slots({ chord: { start: 0, end: TEXT.length + 1 } }) }),
  overlap: envelope({ slots: slots({ chord: { start: 0, end: 5 }, span: { start: 4, end: 8 } }) }),
  "suggests nothing": envelope({ slots: slots() }), "suggests with a reason": envelope({ reason: "unit" }), "suggests with a field": envelope({ field: "chord" }),
  "suggests with a topic": envelope({ topic: "run" }), "asks without a reason": envelope({ intent: "clarify", slots: slots() }),
  "asks with a span": envelope({ intent: "clarify", reason: "unit" }), "refuses with a topic": envelope({ intent: "refuse", slots: slots(), reason: "unsafe", topic: "run" }),
  "explains nothing": envelope({ intent: "explain", slots: slots() }), "explains with a field": envelope({ intent: "explain", slots: slots(), topic: "run", field: "chord" }),
}), 502, "invalid_reply"));

test("a span cannot cut a character in two", (t) =>
  fails(t, envelopes({ start: envelope({ slots: slots({ chord: { start: 1, end: 4 } }) }), end: envelope({ slots: slots({ chord: { start: 0, end: 1 } }) }) }, "\u{1F6E9} 5 degrees"),
    502, "invalid_reply", "\u{1F6E9} 5 degrees"));

test("only one completed message with one text counts", (t) => fails(t, {
  "two messages": reply(completed("", { output: [...message([good]).output, ...message([good]).output] })),
  "two texts": reply(completed("", message([good, good]))), "no output": reply(completed("", { output: [] })), "no content": reply(completed("", message([]))),
  "a tool call": reply(completed("", { output: [{ type: "function_call", name: CANARY, arguments: "{}" }] })),
  "a reasoning item first": reply(completed("", { output: [{ type: "reasoning", summary: [] }, ...message([good]).output] })),
  "message in progress": reply(completed("", message([good], { status: "in_progress" }))), "message of the user": reply(completed("", message([good], { role: "user" }))),
  commentary: reply(completed("", message([good], { phase: "commentary" }))), "text is not a string": reply(completed("", message([output(plain)]))),
  "another model": reply(completed(JSON.stringify(plain), { model: `gpt-5.4-mini-${CANARY}` })), "a list of the model": reply(completed(JSON.stringify(plain), { model: ["gpt-5.4-mini"] })), "no model": reply(completed(JSON.stringify(plain), { model: null })),
  "not a response": reply(completed(JSON.stringify(plain), { object: "list" })),
  queued: reply(completed(JSON.stringify(plain), { status: "queued" })), "not JSON": reply([Buffer.from(CANARY)]), "null": reply(null), "list": reply([Buffer.from("[]")]),
  "not UTF-8": reply([Buffer.from(JSON.stringify(completed(JSON.stringify(plain)))), Buffer.from([0xff])]),
  "another type": reply(completed(JSON.stringify(plain)), 200, { "content-type": "text/html" }), "no type": reply(completed(JSON.stringify(plain)), 200, {}),
  compressed: reply(completed(JSON.stringify(plain)), 200, { "content-type": "application/json", "content-encoding": "gzip" }),
  "over 64 KiB": reply(completed(JSON.stringify(plain), { instructions: "x".repeat(65536) })),
}, 502, "invalid_reply"));

test("a body without an end is given up at the limit", async (t) => {
  let parts = 0;
  const endless = async function* () { for (;;) { parts += 1; yield Buffer.alloc(1024, 32); } };
  const gateway = await start(t, { ...reply({}), body: endless() });
  assert.equal(code(await gateway.ask(TEXT)), "invalid_reply");
  assert.equal(parts, 65);
});

test("a refusal of the model is said to be one", (t) => fails(t, {
  refusal: reply(completed("", message([{ type: "refusal", refusal: CANARY }]))),
  "refusal after a text": reply(completed("", message([good, { type: "refusal", refusal: CANARY }]))),
}, 502, "refused"));

test("an incomplete answer is never used", (t) => fails(t, Object.fromEntries(
  ["max_output_tokens", "content_filter", CANARY].map((reason) =>
    [reason, reply(completed(JSON.stringify(plain), { status: "incomplete", incomplete_details: { reason } }))])), 502, "incomplete"));

const error = { error: { message: `Incorrect API key provided: ${KEY} ${CANARY}`, type: CANARY, code: CANARY } };
test("a failing provider is unavailable, asked once, and not quoted", (t) => fails(t, {
  ...Object.fromEntries([201, 204, 301, 307, 308, 400, 401, 403, 429, 500, 503].map((status) =>
    [status, reply(error, status, { "content-type": "application/json", location: `https://example.com/${CANARY}`, "retry-after": "0", "x-request-id": CANARY })])),
  "failed with 200": reply(completed(JSON.stringify(plain), { status: "failed", error: { code: "server_error", message: CANARY } })),
  "completed with an error": reply(completed(JSON.stringify(plain), { error: { code: CANARY } })),
  "no connection": () => { throw new Error(`connect ECONNREFUSED ${KEY} ${CANARY}`); },
  "lost on the way": { ...reply({}), body: (async function* () { yield Buffer.from("{"); throw new Error(`reset ${KEY} ${CANARY}`); })() },
}, 502, "unavailable"));

test("a wordy but valid answer comes back in one form, with nothing added", async (t) => {
  const gateway = await start(t, reply(completed(JSON.stringify(plain, null, 2), { status: "completed", ...message([output(`\n${JSON.stringify(plain, null, 2)}\n`)], { phase: "final_answer" }), metadata: { CANARY } })));
  assert.equal((await gateway.ask(TEXT)).text, JSON.stringify(envelope()));
});

test("the page names the route, the address, the model and the token limits that are used", async (t) => {
  const { GATEWAY } = await import(`${FRONTEND}/src/copilot/contract.ts`);
  const gateway = await start(t);
  await gateway.ask(TEXT);
  const { model, max_output_tokens: outputTokens } = JSON.parse(gateway.sent[0].body);
  assert.deepEqual(GATEWAY, { route: ROUTE, address: gateway.sent[0].url, model, inputTokens: INPUT_TOKENS, outputTokens });
  assert.equal(outputTokens, OUTPUT_TOKENS);
});

test("the contract and the limits are those of the workbench", async (t) => {
  const { LIMITS: own } = await import(`${FRONTEND}/src/copilot/contract.ts`);
  const { read } = await import(`${FRONTEND}/src/copilot/grammar.ts`);
  assert.deepEqual([LIMITS.text, LIMITS.envelope], [own.input, own.output]);
  assert.ok(LIMITS.time < own.time, "the gateway has to give up before the page does");
  // Every request of the frozen evaluation set, with the answer that the workbench would accept.
  let cases = 0;
  const historical = await start(t, undefined, {
    ask: async (text) => envelopeOf(JSON.stringify(read(text)), text), attempts: Infinity,
  });
  const gateway = await start(t, ({ body }) => {
    const { input } = JSON.parse(body);
    return reply(completed(JSON.stringify(wire(read(input), input))));
  }, { attempts: Infinity });
  const evaluation = JSON.parse(readFileSync(`${FRONTEND}/tests/data/copilot.json`, "utf8"));
  const stated = (value) => (typeof value !== "object" || value === null ? [] : Object.entries(value)
    .flatMap(([key, inner]) => (key === "text" && typeof inner === "string" ? [inner] : stated(inner))));
  for (const text of new Set(stated(evaluation))) {
    if (text.trim() === "" || Buffer.byteLength(text) > LIMITS.text || text.includes("\0") || !text.isWellFormed()) continue;
    const expected = read(text);
    // Internal v1 retains every historical case, even when a quote repeats.
    const original = await historical.ask(text);
    assert.equal(original.status, 200, text);
    assert.deepEqual(JSON.parse(original.text), expected, text);
    const answer = await gateway.ask(text);
    if (["0 degrees, 1 m chord, 1 metre span", "1 m chord, 1 m span, 5 degrees"].includes(text)) {
      assert.deepEqual([answer.status, code(answer)], [502, "invalid_reply"]);
    } else {
      assert.equal(answer.status, 200, text);
      assert.deepEqual(JSON.parse(answer.text), expected, text);
    }
    cases += 1;
  }
  assert.ok(cases >= 60, `${cases} requests`);
});
