// SPDX-License-Identifier: Apache-2.0
// The gateway in a rehearsal: which requests of the page it takes, and what it tells the sender.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import test from "node:test";
import { PLAN } from "../src/plan.js";
import { askSender, tellSender } from "../src/sender.js";
import { code, envelope, start } from "./support.js";

const FRONTEND = process.env.FRONTEND ?? "/frontend";
const { requests: APPROVED } = JSON.parse(readFileSync(new URL("approved.json", import.meta.url), "utf8"));
const of = (step, more = {}) => JSON.stringify({ version: 1, text: APPROVED[step - 1].text, step, sha256: APPROVED[step - 1].sha256, ...more });

const RECEIPT = "0123456789abcdef".repeat(4);
/** A gateway in a rehearsal, next to a stand-in for the sender that writes down what it is told. */
async function rehearse(t, answer = ({ step, receipt }) => [200, receipt ? { version: 1, acknowledged: step } : PLAN[step - 1].envelope], options = {}) {
  const told = [];
  const sender = http.createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8").on("data", (data) => { body += data; }).on("end", async () => {
      told.push([request.method, request.url, body]);
      const [status, value, receipt = RECEIPT] = await answer(JSON.parse(body));
      response.writeHead(status, { "Content-Type": "application/json", ...(receipt && { "X-Copilot-Receipt": receipt }) }).end(typeof value === "string" ? value : JSON.stringify(value));
    });
  });
  await new Promise((resolve) => { sender.listen(0, "127.0.0.1", resolve); });
  t.after(() => { sender.closeAllConnections(); sender.close(); });
  const at = `http://127.0.0.1:${sender.address().port}`;
  const gateway = await start(t, undefined, { mode: "rehearsal", ask: askSender(`${at}/send`), tell: tellSender(`${at}/received`), ...options });
  return { ...gateway, told, step: (step, more) => gateway.send({ body: of(step, more) }) };
}

test("the approved texts, hashes and answers are the reviewed ones, here and in the page", async () => {
  assert.deepEqual(PLAN.map(({ step, text, sha256 }) => ({ step, text, sha256 })), APPROVED.map(({ text, sha256 }, i) => ({ step: i + 1, text, sha256 })));
  const { REHEARSAL } = await import(`${FRONTEND}/src/copilot/contract.ts`);
  const { read } = await import(`${FRONTEND}/src/copilot/grammar.ts`);
  assert.deepEqual(REHEARSAL.map(({ step, text, sha256 }) => ({ step, text, sha256 })), PLAN.map(({ step, text, sha256 }) => ({ step, text, sha256 })));
  for (const { text, envelope: expected } of PLAN) assert.deepEqual(read(text), expected, text);
});

test("the sender is told a step and its hash, and the page gets the envelope and its receipt", async (t) => {
  const gateway = await rehearse(t);
  for (const { step, sha256, envelope: expected } of PLAN) {
    const got = await gateway.step(step);
    assert.deepEqual([got.status, got.headers["x-copilot-mode"], got.headers["x-copilot-receipt"], JSON.parse(got.text)], [200, "rehearsal", RECEIPT, expected]);
    assert.deepEqual(gateway.told.at(-1), ["POST", "/send", JSON.stringify({ step, sha256 })]);
  }
  assert.equal(gateway.told.length, 3);
});

const receiptOf = (step, more = {}) => JSON.stringify({ version: 1, step, sha256: APPROVED[step - 1].sha256, receipt: RECEIPT, ...more });
test("a receipt goes to its own place, without words, and what the sender says about it is checked", async (t) => {
  let answer = [200, { version: 1, acknowledged: 1 }];
  const gateway = await rehearse(t, () => answer);
  const got = await gateway.send({ body: receiptOf(1) });
  assert.deepEqual([got.status, got.text, got.headers["x-copilot-mode"], got.headers["x-copilot-receipt"]], [200, '{"version":1,"acknowledged":1}', "rehearsal", undefined]);
  assert.deepEqual(gateway.told, [["POST", "/received", JSON.stringify({ step: 1, sha256: APPROVED[0].sha256, receipt: RECEIPT })]]);
  for (const [reply, expected] of [
    [[409, { error: { code: "stale_receipt" }, sent: false }], "stale_receipt"], [[409, { error: { code: "stopped" }, sent: false }], "stopped"],
    [[200, { version: 1, acknowledged: 2 }], "unavailable"], [[200, { version: 1, acknowledged: 1, canary: 1 }], "unavailable"], [[200, "canary"], "unavailable"],
  ]) {
    answer = reply;
    const refused = await gateway.send({ body: receiptOf(1) });
    assert.equal(code(refused), expected, JSON.stringify(reply));
    assert.ok(!refused.text.includes("canary"));
  }
  assert.ok(gateway.logs.every(({ sent, acknowledges }) => sent === false && acknowledges === 1));
  assert.ok(!JSON.stringify(gateway.logs).includes(RECEIPT));
  const told = gateway.told.length;
  assert.equal(code(await gateway.send({ body: receiptOf(1), headers: { Origin: "http://example.com" } })), "cross_origin_refused");
  assert.equal(code(await gateway.send({ body: receiptOf(1, { receipt: "x" }) })), "invalid_request");
  assert.equal(gateway.told.length, told);
});

test("anything but an approved request ends here", async (t) => {
  const gateway = await rehearse(t);
  for (const [name, status, expected, body] of [
    ["the usual request", 400, "invalid_request", JSON.stringify({ version: 1, text: APPROVED[0].text })],
    ["more", 400, "invalid_request", of(1, { model: "other" })],
    ["a repeated key", 400, "invalid_request", of(1).replace("{", '{"step":2,')],
    ["another version", 400, "invalid_request", of(1, { version: 2 })],
    ["another angle", 403, "not_approved", of(1, { text: "Set the angle of attack to 0 degrees." })],
    ["another space", 403, "not_approved", of(1, { text: "Set the angle of attack to 5 degrees. " })],
    ["the text of another step", 403, "not_approved", of(1, { text: APPROVED[1].text })],
    ["the hash of another step", 403, "not_approved", of(1, { sha256: APPROVED[1].sha256 })],
    ["a step as text", 403, "not_approved", of(1, { step: "1" })],
    ["a fourth step", 403, "not_approved", of(1, { step: 4 })],
  ]) {
    const got = await gateway.send({ body });
    assert.deepEqual([got.status, code(got)], [status, expected], name);
  }
  assert.equal((await gateway.send({ body: of(1), headers: { Origin: "http://example.com" } })).status, 403);
  assert.equal(gateway.told.length, 0);
});

test("the usual gateway refuses a request of the rehearsal", async (t) => {
  const gateway = await start(t);
  assert.equal(code(await gateway.send({ body: of(1) })), "invalid_request");
  assert.equal(code(await gateway.send({ body: receiptOf(1) })), "invalid_request");
  assert.equal(gateway.sent.length, 0);
});

test("only the sender can say that nothing was sent, and only known words of it are passed on", async (t) => {
  let answer;
  const gateway = await rehearse(t, () => answer);
  for (const [reply, expected, sent] of [
    [[409, { error: { code: "out_of_order" }, sent: false }], "out_of_order", false], [[409, { error: { code: "stopped" }, sent: false }], "stopped", false],
    [[403, { error: { code: "not_approved" }, sent: false }], "not_approved", false], [[503, { error: { code: "not_configured" }, sent: false }], "not_configured", false],
    [[504, { error: { code: "timeout" }, sent: true }], "timeout", true], [[502, { error: { code: "refused" }, sent: true }], "refused", true],
    // The same code after the request, and whatever leaves it open.
    [[409, { error: { code: "stopped" }, sent: true }], "stopped", true], [[409, { error: { code: "stopped" } }], "stopped", true],
    [[409, { error: { code: "stopped" }, sent: "false" }], "stopped", true], [[409, { error: { code: "stopped" }, sent: null }], "stopped", true],
    [[502, { error: { code: "canary" }, sent: false }], "unavailable", true], [[502, "canary"], "unavailable", true],
    [[200, PLAN[0].envelope, ""], "invalid_reply", true], [[200, PLAN[0].envelope, "canary"], "invalid_reply", true],
    [[200, envelope({ intent: "canary" })], "invalid_reply", true], [[200, "x".repeat(9000)], "invalid_reply", true],
  ]) {
    answer = reply;
    const got = await gateway.step(1);
    assert.deepEqual([code(got), gateway.logs.at(-1).sent], [expected, sent], JSON.stringify(reply).slice(0, 80));
    assert.ok(!got.text.includes("canary"));
  }
});

test("a double click is one request to the sender, and a lost answer stops the gateway too", { timeout: 5000 }, async (t) => {
  let go;
  const gateway = await rehearse(t, async ({ step }) => { await new Promise((resolve) => { go = resolve; }); return [200, PLAN[step - 1].envelope]; }, { time: 60_000 });
  const leave = new AbortController();
  const first = gateway.send({ body: of(1), signal: leave.signal }).catch(() => "left");
  while (!go) await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(code(await gateway.step(1)), "busy");
  leave.abort();
  assert.equal(await first, "left");
  while (gateway.logs.length < 2) await new Promise((r) => { setTimeout(r, 5); });
  go();
  // The sender may have finished this step, but the person never heard of it.
  assert.equal(code(await gateway.step(2)), "stopped");
  assert.equal(gateway.told.length, 1);
});

test("without a sender it is unavailable", async (t) => {
  const gateway = await start(t, undefined, { mode: "rehearsal", ask: askSender("http://127.0.0.1:9/send") });
  assert.equal(code(await gateway.send({ body: of(1) })), "unavailable");
});
