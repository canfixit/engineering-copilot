// SPDX-License-Identifier: Apache-2.0
// What the page may ask, how long it may take, and that nothing else reaches the provider.
import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import { LIMITS } from "../src/contract.js";
import { INPUT_TOKENS, OUTPUT_TOKENS } from "../src/openai.js";
import { code, completed, wire, envelope, KEY, reply, ROUTE, slots, start, TEXT } from "./support.js";

const ask = (text) => ({ body: JSON.stringify({ version: 1, text }) });

/** Each must be refused with this status before anything goes out. */
async function refuses(t, cases, options) {
  const gateway = await start(t, undefined, options);
  for (const [name, [status, expected, request]] of Object.entries(cases)) {
    const got = await gateway.send(typeof request === "function" ? request(gateway.port) : request);
    assert.deepEqual([got.status, code(got)], [status, expected], name);
  }
  assert.equal(gateway.sent.length, 0);
}

test("there is one route, for one method", (t) => refuses(t, {
  ...Object.fromEntries(["GET", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"].map((method) => [method, [405, "method_not_allowed", { method, body: "" }]])),
  ...Object.fromEntries(["/", `${ROUTE}/`, `${ROUTE}?`, `${ROUTE}?x=1`, `/${ROUTE}`, `/x/..${ROUTE}`, ROUTE.replace("v1", "%76%31"), ROUTE.toUpperCase(),
    `http://127.0.0.1${ROUTE}`, "/health", "/api/v1/projects"].map((path) => [path, [404, "not_found", { path }]])),
  ...Object.fromEntries(["X-HTTP-Method-Override", "X-HTTP-Method", "X-Method-Override"].map((name) => [name, [405, "method_not_allowed", { headers: { [name]: "" } }]])),
}));

test("only the page of this address can ask", (t) => refuses(t, {
  ...Object.fromEntries([undefined, "example.com", "copilot:8090", "127.0.0.2", "localhost:0", "localhost:65536", "[::1]:8080", "localhost:80:80", ""]
    .map((Host) => [`host ${Host}`, [Host === undefined ? 400 : 421, Host === undefined ? undefined : "misdirected", { headers: { Host } }]])),
  "two hosts": [421, "misdirected", (port) => ({ headers: { Host: [`127.0.0.1:${port}`, `127.0.0.1:${port}`] } })],
  ...Object.fromEntries([undefined, "null", "", "http://example.com", "http://127.0.0.1:1", "http://127.0.0.1"]
    .map((Origin) => [`origin ${Origin}`, [403, "cross_origin_refused", { headers: { Origin } }]])),
  "same port, other name": [403, "cross_origin_refused", (port) => ({ headers: { Origin: `http://localhost:${port}` } })],
  "https": [403, "cross_origin_refused", (port) => ({ headers: { Origin: `https://127.0.0.1:${port}` } })],
  "origin with a path": [403, "cross_origin_refused", (port) => ({ headers: { Origin: `http://127.0.0.1:${port}/` } })],
  "two origins": [403, "cross_origin_refused", (port) => ({ headers: { Origin: [`http://127.0.0.1:${port}`, `http://127.0.0.1:${port}`] } })],
  ...Object.fromEntries(["cross-site", "same-site", "none", "", ["same-origin", "same-origin"]]
    .map((site) => [`site ${site}`, [403, "cross_origin_refused", { headers: { "Sec-Fetch-Site": site } }]])),
  ...Object.fromEntries([undefined, "text/plain", "application/json; charset=latin1", "application/jsonx", ["application/json", "application/json"]]
    .map((type) => [`type ${type}`, [415, "json_required", { headers: { "Content-Type": type } }]])),
  compressed: [415, "json_required", { headers: { "Content-Encoding": "gzip" } }],
}));

test("a request is exactly version 1 with a text", (t) => refuses(t, Object.fromEntries(Object.entries({
  "not JSON": { body: "{" }, empty: { body: "" }, list: { body: "[]" }, null: { body: "null" }, "no version": { body: JSON.stringify({ text: TEXT }) },
  "version as text": { body: JSON.stringify({ version: "1", text: TEXT }) }, "version 2": { body: JSON.stringify({ version: 2, text: TEXT }) },
  "a model": { body: JSON.stringify({ version: 1, text: TEXT, model: "other" }) }, "repeated key": { body: '{"version":1,"text":"a","text":"b"}' },
  "not UTF-8": { body: Buffer.from('{"version":1,"text":"\xff"}', "latin1") }, "byte order mark": { body: `\uFEFF${ask(TEXT).body}` },
  "a number": ask(5), blank: ask(" \n\t"), nul: ask("5\0degrees"), "half a character": { body: '{"version":1,"text":"\\ud83d"}' },
  "one byte too long": ask("x".repeat(LIMITS.text + 1)), "too long in bytes only": ask("°".repeat(LIMITS.text / 2 + 1)),
}).map(([name, request]) => [name, [400, "invalid_request", request]]))));

test("a body has a limit that every valid request fits in", async (t) => {
  await refuses(t, { "too large": [413, "too_large", { body: " ".repeat(LIMITS.body + 1) }] });
  const gateway = await start(t, reply(completed(JSON.stringify(envelope({ intent: "refuse", slots: slots(), reason: "unsupported" })))));
  // Every byte of it is written as six.
  const text = `5${"\u0001".repeat(LIMITS.text - 1)}`;
  const answer = await gateway.send(ask(text));
  assert.equal(gateway.sent.length, 1);
  assert.equal(JSON.parse(gateway.sent[0].body).input, text);
  assert.equal(answer.status, 200);
});

test("names in any case, the default port and a charset are the same page", async (t) => {
  const gateway = await start(t);
  for (const headers of [
    { Host: "LocalHost:8080", Origin: "http://localhost:8080" }, { Host: "localhost", Origin: "http://localhost:80" }, { Host: "127.0.0.1:80", Origin: "http://127.0.0.1" },
    { "Content-Type": "Application/JSON; charset=UTF-8" }, { "Sec-Fetch-Site": "same-origin" },
  ]) assert.equal((await gateway.send({ headers })).status, 200, JSON.stringify(headers));
});

test("the longest request and answer stay within the bounds in tokens", async (t) => {
  const gateway = await start(t);
  // A byte-level tokenizer makes at most one token of each byte. "°" is two bytes.
  const text = "°".repeat(LIMITS.text / 2);
  await gateway.send(ask(text));
  const { instructions, input, text: { format } } = JSON.parse(gateway.sent[0].body);
  const bytes = [instructions, input, JSON.stringify(format)].reduce((sum, part) => sum + Buffer.byteLength(part), 0);
  assert.ok(bytes + 2048 <= INPUT_TOKENS, `${bytes} bytes and a reserve of 2048 for ${INPUT_TOKENS} tokens`);
  assert.equal(INPUT_TOKENS, 12_288);
  const longest = envelope({ intent: "suggest", slots: Object.fromEntries(Object.keys(slots()).map((name) => [name, { start: 4095, end: 4096 }])),
    field: "freestream_velocity", reason: "unsupported", topic: "assessment" });
  assert.ok(Buffer.byteLength(JSON.stringify(longest)) <= OUTPUT_TOKENS);
});

test("a provider that does not answer in time is given up, and not asked again", async (t) => {
  let aborted = 0;
  for (const answer of [
    (request, signal) => new Promise((resolve, reject) => { signal.addEventListener("abort", () => { aborted += 1; reject(new Error("aborted")); }); }),
    () => new Promise(() => {}), // Does not even react to being cancelled.
    // Keeps sending, so that only a limit on the whole attempt ends it.
    (request, signal) => ({ ...reply({}), body: (async function* () { while (!signal.aborted) { yield Buffer.from(" "); await new Promise((r) => { setTimeout(r, 10); }); } throw new Error("aborted"); })() }),
  ]) {
    const gateway = await start(t, answer, { time: 200 });
    const began = performance.now();
    const got = await gateway.ask(TEXT);
    assert.deepEqual([got.status, code(got)], [504, "timeout"]);
    assert.ok(performance.now() - began < 1500);
    assert.equal(gateway.sent.length, 1);
  }
  assert.equal(aborted, 1);
});

test("a body that does not say how long it is has the same limit", { timeout: 5000 }, async (t) => {
  const gateway = await start(t);
  const host = `127.0.0.1:${gateway.port}`;
  const chunk = " ".repeat(LIMITS.body + 1);
  const socket = net.connect(gateway.port, "127.0.0.1");
  // Without the last chunk, so the answer cannot have waited for the end.
  socket.write(`POST ${ROUTE} HTTP/1.1\r\nHost: ${host}\r\nOrigin: http://${host}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n${chunk.length.toString(16)}\r\n${chunk}\r\n`);
  assert.match(String(await new Promise((resolve) => { socket.once("data", resolve); })), /^HTTP\/1\.1 413 /);
  socket.destroy();
  assert.equal(gateway.sent.length, 0);
});

test("the time also counts for the page's own body", async (t) => {
  const gateway = await start(t, undefined, { time: 200 });
  const socket = net.connect(gateway.port, "127.0.0.1");
  const host = `127.0.0.1:${gateway.port}`;
  socket.write(`POST ${ROUTE} HTTP/1.1\r\nHost: ${host}\r\nOrigin: http://${host}\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{`);
  const [data] = await Promise.race([new Promise((resolve) => { socket.once("data", (data) => { resolve([String(data)]); }); }), new Promise((r) => { setTimeout(r, 3000, ["nothing"]); })]);
  socket.destroy();
  assert.match(data, /^HTTP\/1\.1 504 /);
  assert.equal(gateway.sent.length, 0);
});

test("one attempt at a time, and a cancelled one makes room", { timeout: 5000 }, async (t) => {
  let cancelled;
  const wasCancelled = new Promise((resolve) => { cancelled = resolve; });
  let first = true;
  const gateway = await start(t, (request, signal) => {
    if (!first) return reply(completed(JSON.stringify(wire())));
    first = false;
    return new Promise((resolve, reject) => { signal.addEventListener("abort", () => { cancelled(); reject(new Error("aborted")); }); });
  }, { time: 60_000 });
  const leave = new AbortController();
  const waiting = gateway.send({ signal: leave.signal }).catch(() => "left");
  while (gateway.sent.length === 0) await new Promise((r) => { setTimeout(r, 5); });
  const second = await gateway.ask(TEXT);
  assert.deepEqual([second.status, code(second)], [429, "busy"]);
  assert.equal(gateway.sent.length, 1);
  leave.abort();
  assert.equal(await waiting, "left");
  await wasCancelled;
  assert.equal((await gateway.ask(TEXT)).status, 200);
});

test("attempts are counted before they are sent, whatever becomes of them", async (t) => {
  let fail = true;
  const gateway = await start(t, () => { fail = !fail; if (!fail) throw new Error("lost"); return reply(completed(JSON.stringify(wire()))); }, { attempts: 3 });
  const codes = [];
  for (let i = 0; i < 5; i += 1) codes.push((await gateway.ask(TEXT)).status);
  assert.deepEqual(codes, [502, 200, 502, 429, 429]);
  assert.equal(code(await gateway.ask(TEXT)), "budget_spent");
  assert.equal(gateway.sent.length, 3);
});

test("without a provider it says so, and still refuses what is wrong", async (t) => {
  for (const [mode, expected] of [["disabled", "disabled"], ["fake", "not_configured"]]) {
    const gateway = await start(t, undefined, { mode, ask: undefined });
    const got = await gateway.ask(TEXT);
    assert.deepEqual([got.status, code(got), got.headers["x-copilot-mode"]], [503, expected, mode]);
    assert.equal((await gateway.send({ headers: { Origin: "http://example.com" } })).status, 403);
    assert.equal(gateway.sent.length, 0);
  }
});

test("a log line has an outcome, a status and a duration, and no words of anybody", async (t) => {
  const gateway = await start(t, reply({ error: { message: KEY } }, 401));
  await gateway.ask(TEXT);
  await gateway.send({ path: `/${KEY}`, headers: { Origin: `http://${KEY}` } });
  assert.deepEqual(gateway.logs.map(({ ms, ...entry }) => { assert.equal(typeof ms, "number"); return entry; }), [
    { outcome: "unavailable", status: 502, sent: true, upstream: 401 }, { outcome: "not_found", status: 404, sent: false },
  ]);
});
