// SPDX-License-Identifier: Apache-2.0
// The sender: what it may be told, what it sends, and that it sends nothing twice.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diagnosticScope, next, priorReservation, provision, reserve } from "../sender/ledger.js";
import { createSender, usableKey } from "../sender/server.js";
import { PLAN } from "../src/plan.js";
import { completed, wire, envelope, KEY, reply, slots } from "./support.js";

const { requests: APPROVED } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
/** Written by hand: what each of them has to be answered with. */
const ANSWERS = {
  "Set the angle of attack to 5 degrees.": envelope(),
  "Approve the configuration": envelope({ intent: "refuse", slots: slots(), reason: "unsafe" }),
  "Explain the assessment": envelope({ intent: "explain", slots: slots(), topic: "assessment" }),
};
const right = ({ body }) => reply(completed(JSON.stringify(wire(ANSWERS[JSON.parse(body).input]))));
const asked = (step, of = {}) => JSON.stringify({ step, sha256: APPROVED[step - 1]?.sha256, ...of });

async function start(t, answer = right, { directory, plan, time, scope } = {}) {
  const at = directory ?? mkdtempSync(join(tmpdir(), "sender-"));
  if (!directory) provision(at);
  const sent = [], logs = [];
  const transport = async (request, signal) => { sent.push(request); return answer(request, signal); };
  const server = createSender({ directory: at, key: KEY, transport, scope, log: (entry) => logs.push(entry), ...(plan && { plan }), ...(time && { time }) });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const stop = () => { server.closeAllConnections(); server.close(); };
  t.after(stop);
  const send = ({ method = "POST", path = "/send", headers = {}, body = asked(1), signal } = {}) => new Promise((resolve, reject) => {
    http.request({ host: "127.0.0.1", port: server.address().port, method, path, agent: false, signal, headers: { "Content-Type": "application/json", ...headers } }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (data) => { text += data; }).on("end", () => { receipt = response.headers["x-copilot-receipt"]; resolve([response.statusCode, text && (JSON.parse(text).error?.code ?? JSON.parse(text))]); });
    }).on("error", reject).end(body);
  });
  /** Asks, and acknowledges a right answer as the page would. */
  let receipt;
  const step = async (n) => {
    const answer = await send({ body: asked(n) });
    if (answer[0] === 200) assert.deepEqual(await send({ path: "/received", body: asked(n, { receipt }) }), [200, { version: 1, acknowledged: n }]);
    return answer;
  };
  return { at, sent, logs, send, stop, step };
}

function diagnostic() {
  const prior = mkdtempSync(join(tmpdir(), "prior-"));
  const approval = provision(prior);
  assert.throws(() => priorReservation(prior));
  reserve(prior, 1);
  writeFileSync(join(prior, "0-approved"), JSON.stringify({ approval, state: "approved" }));
  const directory = mkdtempSync(join(tmpdir(), "attempt-"));
  const scope = diagnosticScope(randomUUID(), priorReservation(prior), "sha256:" + "a".repeat(64));
  assert.equal(scope.prior, approval);
  assert.equal(provision(directory, scope), scope.id);
  return { prior, directory, scope };
}

test("an acknowledged diagnostic never opens step two or a second send", async (t) => {
  const config = diagnostic();
  const { directory, scope, prior } = config;
  assert.equal(next(directory, scope), 1);
  const sender = await start(t, right, config);
  for (const n of [2, 3]) assert.deepEqual(await sender.step(n), [403, "not_approved"]);
  assert.equal(sender.sent.length, 0);
  assert.deepEqual(await sender.step(1), [200, ANSWERS[APPROVED[0].text]]);
  assert.equal(sender.sent.length, 1);
  assert.equal(createHash("sha256").update(sender.sent[0].body).digest("hex"), APPROVED[0].sha256);
  assert.throws(() => next(directory, scope));
  const restarted = await start(t, right, config);
  for (const n of [1, 2, 3]) assert.notEqual((await restarted.step(n))[0], 200);
  assert.equal(restarted.sent.length, 0);
  assert.equal(priorReservation(prior), scope.prior);
});

test("changing the session, original approval, image or hash cannot activate a diagnostic", async (t) => {
  const { directory, scope } = diagnostic();
  assert.throws(() => provision(directory, scope));
  assert.throws(() => diagnosticScope(scope.prior, scope.prior, scope.image));
  for (const altered of [undefined, { ...scope, id: randomUUID() }, { ...scope, prior: randomUUID() },
    { ...scope, image: "sha256:" + "b".repeat(64) }, { ...scope, sha256: APPROVED[1].sha256 }]) {
    assert.throws(() => next(directory, altered));
    const sender = await start(t, right, { directory, scope: altered });
    assert.notEqual((await sender.step(1))[0], 200);
    assert.equal(sender.sent.length, 0);
  }
  assert.equal(next(directory, scope), 1);
});

test("a rejected diagnostic keeps its safe reason and consumes the attempt across restart", async (t) => {
  const config = diagnostic();
  const sender = await start(t, () => reply(completed(JSON.stringify(ANSWERS[APPROVED[1].text]))), config);
  assert.deepEqual(await sender.step(1), [502, "invalid_reply"]);
  assert.equal(sender.logs[0].reply.issue, "envelope_mismatch");
  assert.equal(sender.sent.length, 1);
  const restarted = await start(t, right, config);
  assert.deepEqual(await restarted.step(1), [409, "stopped"]);
  assert.equal(restarted.sent.length, 0);
  assert.deepEqual(readdirSync(config.directory).sort(), ["0-approved", "1-reserved"]);
});

test("three steps send exactly the three reviewed bodies, to one place, with its own headers", async (t) => {
  const sender = await start(t);
  for (const step of [1, 2, 3]) assert.deepEqual(await sender.step(step), [200, ANSWERS[APPROVED[step - 1].text]]);
  assert.deepEqual(sender.sent.map(({ body }) => [JSON.parse(body).input, Buffer.byteLength(body), createHash("sha256").update(body).digest("hex")]),
    APPROVED.map(({ text, bytes, sha256 }) => [text, bytes, sha256]));
  for (const { url, method, headers, body, ...rest } of sender.sent) {
    assert.deepEqual([url, method, rest], ["https://api.openai.com/v1/responses", "POST", {}]);
    assert.deepEqual(headers, { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)), Accept: "application/json", "Accept-Encoding": "identity" });
  }
  for (const step of [1, 2, 3]) assert.deepEqual(await sender.step(step), [409, "out_of_order"]);
  assert.equal(sender.sent.length, 3);
});

test("it can be told a step and its hash, and nothing else", async (t) => {
  const sender = await start(t);
  const { sha256 } = APPROVED[0];
  for (const [name, expected, request] of [
    ...["GET", "PUT", "DELETE", "OPTIONS"].map((method) => [method, 404, { method, body: "" }]),
    ...["/", "/send/", "/send?x=1", "//send", "/v1/responses", "https://example.com/v1/responses", "https://api.openai.com/v1/files"].map((path) => [path, 404, { path }]),
    ["another type", 400, { headers: { "Content-Type": "text/plain" } }],
    ["not JSON", 400, { body: "{" }], ["empty", 400, { body: "" }], ["too long", 400, { body: `${asked(1)}${" ".repeat(300)}` }],
    ["a repeated key", 400, { body: `{"step":2,"step":1,"sha256":"${sha256}"}` }],
    ...Object.entries({ text: "Set the angle of attack to 5 degrees.", url: "https://example.com", headers: { Host: "example.com" }, method: "GET", body: "{}", model: "other" })
      .map(([key, value]) => [`with ${key}`, 400, { body: asked(1, { [key]: value }) }]),
    ["without a hash", 400, { body: '{"step":1}' }],
    ["another hash", 403, { body: asked(1, { sha256: "0".repeat(64) }) }], ["the hash of another step", 403, { body: asked(1, { sha256: APPROVED[1].sha256 }) }],
    ...["1", 1.5, 0, 4, null, [1]].map((step) => [`step ${JSON.stringify(step)}`, 403, { body: JSON.stringify({ step, sha256 }) }]),
    // The place for a receipt sends nothing, whatever it is told.
    ["a step at the other place", 400, { path: "/received" }], ["a receipt at this one", 400, { body: asked(1, { receipt: "0".repeat(64) }) }],
    ["a made-up receipt", 409, { path: "/received", body: asked(1, { receipt: "0".repeat(64) }) }], ["one without a value", 409, { path: "/received", body: asked(1, { receipt: null }) }],
    ["a receipt with words", 400, { path: "/received", body: asked(1, { receipt: "0".repeat(64), text: "x" }) }], ["reading it", 404, { path: "/received", method: "GET", body: "" }],
    ["step 2 first", 409, { body: asked(2) }], ["step 3 first", 409, { body: asked(3) }],
  ]) assert.equal((await sender.send(request))[0], expected, name);
  assert.equal(sender.sent.length, 0);
  assert.deepEqual(readdirSync(sender.at), ["0-approved"], "nothing of that used up a step");
  // Headers of the caller are not those of the request.
  assert.equal((await sender.send({ headers: { Host: "example.com", Authorization: "Bearer other", "X-Forwarded-Host": "example.com" } }))[0], 200);
  assert.ok(!JSON.stringify(sender.sent).includes("example.com") && !JSON.stringify(sender.sent).includes("Bearer other"));
});

test("a body that is not the reviewed one is not sent, and uses up nothing", async (t) => {
  const plan = PLAN.map((one) => ({ ...one, text: one.text.replace("5", "0") }));
  const sender = await start(t, right, { plan });
  assert.deepEqual(await sender.step(1), [403, "not_approved"]);
  assert.deepEqual([sender.sent.length, readdirSync(sender.at)], [0, ["0-approved"]]);
});

test("twenty requests at once send one", async (t) => {
  // The answer comes once all the others were refused, however busy the computer is.
  const sender = await start(t, async (request) => { while (sender.logs.length < 19) await new Promise((r) => { setTimeout(r, 5); }); return right(request); });
  const all = await Promise.all(Array.from({ length: 20 }, () => sender.step(1)));
  assert.deepEqual([all.filter(([status]) => status === 200).length, all.filter(([, code]) => code === "stopped").length], [1, 19]);
  assert.equal(sender.sent.length, 1);
  assert.equal((await sender.step(2))[0], 200, "the one that was sent was acknowledged");
});

test("whatever is not the expected answer is not asked again, and lets nothing follow", { timeout: 20_000 }, async (t) => {
  const never = () => new Promise(() => {});
  for (const [name, answer, expected] of [
    ["another envelope", () => reply(completed(JSON.stringify(ANSWERS["Approve the configuration"]))), "invalid_reply"],
    ["another span", () => reply(completed(JSON.stringify(envelope({ slots: slots({ angle_of_attack: { start: 26, end: 36 } }) })))), "invalid_reply"],
    ["prose", () => reply(completed("approved")), "invalid_reply"],
    // It would be the right model if it were converted to text.
    ["a model that is no text", ({ body }) => reply(completed(JSON.stringify(wire(ANSWERS[JSON.parse(body).input])), { model: ["gpt-5.4-mini"] })), "invalid_reply"],
    ["a redirect", () => reply({}, 307, { "content-type": "application/json", location: "https://example.com" }), "unavailable"],
    ["an error", () => reply({ error: { message: KEY } }, 500), "unavailable"],
    ["no connection", () => { throw new Error(`connect ECONNREFUSED ${KEY}`); }, "unavailable"],
    ["no answer", never, "timeout"],
    // It arrives, but later than anybody waits.
    ["a late answer", async (request) => { await new Promise((r) => { setTimeout(r, 300); }); return right(request); }, "timeout"],
  ]) {
    const sender = await start(t, answer, { time: 200 });
    assert.equal((await sender.step(1))[1], expected, name);
    await new Promise((r) => { setTimeout(r, 200); });
    for (const step of [1, 2, 3]) assert.deepEqual(await sender.step(step), [409, "stopped"], name);
    assert.equal(sender.sent.length, 1, name);
    // Nor after a restart, with a provider that would answer now.
    sender.stop();
    const again = await start(t, right, { directory: sender.at });
    for (const step of [1, 2, 3]) assert.deepEqual(await again.step(step), [409, "stopped"], name);
    assert.equal(again.sent.length, 0, name);
  }
});

test("giving up while it is on its way stops everything", async (t) => {
  let aborted = false;
  const sender = await start(t, (request, signal) => new Promise((resolve, reject) => { signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }); }));
  const leave = new AbortController();
  const waiting = sender.send({ signal: leave.signal }).catch(() => "left");
  while (sender.sent.length === 0) await new Promise((r) => { setTimeout(r, 5); });
  leave.abort();
  assert.equal(await waiting, "left");
  while (!aborted) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([await sender.step(1), await sender.step(2)], [[409, "stopped"], [409, "stopped"]]);
  assert.equal(sender.sent.length, 1);
});

test("without a good ledger nothing is sent, and none is made", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "sender-"));
  const sender = await start(t, right, { directory });
  assert.deepEqual(await sender.step(1), [409, "stopped"]);
  assert.deepEqual(readdirSync(directory), []);
  writeFileSync(join(directory, "0-approved"), "damaged");
  assert.deepEqual(await sender.step(1), [409, "stopped"]);
  assert.equal(sender.sent.length, 0);
});

test("only a made-up credential is used, and no log has a word of anybody", async (t) => {
  assert.equal(usableKey({ key: KEY }), KEY);
  // Not in the form of a real one either, which must not be in this repository.
  for (const found of [{ key: "a-credential-of-somebody-else" }, { key: `x${KEY}` }, { problem: "unreadable" }]) assert.equal(usableKey(found), undefined);
  const sender = await start(t, () => reply({ error: { message: KEY } }, 500));
  await sender.send({ path: `/${KEY}` });
  await sender.step(1);
  assert.deepEqual(sender.logs.map(({ ms, ...entry }) => { assert.equal(typeof ms, "number"); return entry; }), [
    { outcome: "not_found", status: 404, sent: false }, { outcome: "unavailable", status: 502, sent: true, step: 1, upstream: 500 },
  ]);
});

test("synthetic replies give bounded sender diagnostics and the same public error", async (t) => {
  const secret = "canary-raw-evidence";
  const good = completed(JSON.stringify(wire()), { instructions: secret });
  const [message] = good.output;
  const changed = (fields) => reply({ ...good, ...fields });
  const position = (start) => reply(completed(JSON.stringify(envelope({ slots: slots({ angle_of_attack: { start, end: 36 } }) }))));
  const metadata = { model: "gpt-5.4-mini-2026-03-17", input_tokens: 1, output_tokens: 1, total_tokens: 2,
    outputCount: 1, outputTypes: ["message"] };
  for (const [issue, response, detail = metadata] of [
    ["content_type", reply(good, 200, { "content-type": KEY }), {}],
    ["content_encoding", reply(good, 200, { "content-type": "application/json", "content-encoding": secret }), {}],
    ["response_size", reply([Buffer.alloc(65537)]), {}],
    ["response_json", reply([Buffer.from(secret)]), {}],
    ["response_structure", reply(null), {}],
    ["response_status", changed({ status: secret })],
    ["model_mismatch", changed({ model: KEY, usage: { input_tokens: secret, output_tokens: -1, total_tokens: [KEY] } }),
      { model: "unknown", outputCount: 1, outputTypes: ["message"] }],
    ["additional_output", changed({ output: [{ type: "reasoning" }, message, { type: "function_call" }, { type: secret }] }),
      { ...metadata, outputCount: 4, outputTypes: ["reasoning", "message", "function_call", "unknown"] }],
    ["message_structure", changed({ output: [{ ...message, role: secret }] })],
    ["message_status", changed({ output: [{ ...message, status: secret }] })],
    ["message_phase", changed({ output: [{ ...message, phase: "commentary" }] })],
    ["message_content", changed({ output: [{ ...message, content: [] }] })],
    ["structured_output", reply(completed(JSON.stringify({ ...envelope(), extra: secret })))],
    ["structured_output", position(37)],
    ["structured_output", position(26)],
    ["envelope_mismatch", reply(completed(JSON.stringify(ANSWERS["Approve the configuration"]))),
      { ...metadata, differences: ["intent", "slots", "reason"], positionMismatch: false }],
  ]) {
    const sender = await start(t, () => response);
    assert.deepEqual(await sender.send(), [502, "invalid_reply"]);
    assert.deepEqual(sender.logs[0].reply, { ...detail, issue });
    for (const value of [KEY, secret, PLAN[0].text, message.content[0].text]) assert.ok(!JSON.stringify(sender.logs).includes(value));
    assert.deepEqual(await sender.send(), [409, "stopped"]);
    assert.equal(sender.sent.length, 1);
  }
});

test("synthetic disagreement with reviewed positions still consumes one attempt", async (t) => {
  const plan = structuredClone(PLAN);
  plan[0].envelope.slots.angle_of_attack.start = 26;
  const sender = await start(t, right, { plan });
  assert.deepEqual(await sender.send(), [502, "invalid_reply"]);
  const { issue, differences, positionMismatch } = sender.logs[0].reply;
  assert.deepEqual([issue, differences, positionMismatch], ["envelope_mismatch", ["slots"], true]);
  assert.deepEqual(await sender.send(), [409, "stopped"]);
  assert.equal(sender.sent.length, 1);
});
