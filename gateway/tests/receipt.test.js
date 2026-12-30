// SPDX-License-Identifier: Apache-2.0
// What a lost answer or a failing disk leaves behind: the real gateway, sender and ledger one after another, with
// a transport that counts. "Again" is a new gateway and a new sender, which know only what the ledger says.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { provision } from "../sender/ledger.js";
import { createSender } from "../sender/server.js";
import { askSender, tellSender } from "../src/sender.js";
import { createGateway } from "../src/server.js";
import { completed, wire, envelope, KEY, reply, ROUTE, slots } from "./support.js";

const { requests: APPROVED } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
/** Written by hand: what each of them has to be answered with. */
const ANSWERS = [
  envelope(), envelope({ intent: "refuse", slots: slots(), reason: "unsafe" }), envelope({ intent: "explain", slots: slots(), topic: "assessment" }),
];
const right = ({ body }) => reply(completed(JSON.stringify(wire(ANSWERS[APPROVED.findIndex(({ text }) => text === JSON.parse(body).input)]))));

const listening = async (t, server) => {
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const stop = () => { server.closeAllConnections(); server.close(); };
  t.after(stop);
  return { port: server.address().port, stop };
};
const post = (port, path, body, headers = {}) => new Promise((resolve, reject) => {
  http.request({ host: "127.0.0.1", port, path, method: "POST", agent: false, headers: { "Content-Type": "application/json", ...headers } }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (data) => { text += data; }).on("error", reject)
      .on("end", () => { resolve({ status: response.statusCode, headers: response.headers, text }); });
  }).on("error", reject).end(body);
});
/** Stands between two parts. It gets every complete answer, and with `lose` the other side never does. */
const between = (t, port, lose) => listening(t, http.createServer((request, response) => {
  let body = "";
  request.setEncoding("utf8").on("data", (data) => { body += data; }).on("end", async () => {
    const { host, origin } = request.headers;
    const got = await post(port, request.url, body, { Host: host, ...(origin && { Origin: origin }) });
    if (lose) { lose.push(got.status); request.socket.destroy(); return; }
    response.writeHead(got.status, got.headers).end(got.text);
  });
}));

/** A gateway and a sender. `lost` has the answers that were lost at one boundary. */
async function rig(t, { directory, answer = right, sent = [], loseAt } = {}) {
  const at = directory ?? mkdtempSync(join(tmpdir(), "receipt-"));
  if (!directory) provision(at);
  const senderLog = [], gatewayLog = [], lost = [];
  const transport = async (request) => { sent.push(JSON.parse(request.body).input); return answer(request, at); };
  const sender = await listening(t, createSender({ directory: at, key: KEY, transport, log: (entry) => senderLog.push(entry) }));
  const inner = await between(t, sender.port, loseAt === "sender" && lost);
  const gateway = await listening(t, createGateway({
    mode: "rehearsal", ask: askSender(`http://127.0.0.1:${inner.port}/send`), tell: tellSender(`http://127.0.0.1:${inner.port}/received`),
    log: (entry) => gatewayLog.push(entry),
  }));
  const outer = await between(t, gateway.port, loseAt === "browser" && lost);
  const send = (body) => post(outer.port, ROUTE, JSON.stringify(body), { Host: "localhost:8080", Origin: "http://localhost:8080" })
    .then(({ status, headers, text }) => ({ said: status === 200 ? 200 : JSON.parse(text).error.code, headers, text }), () => ({ said: "lost" }));
  const ask = (n) => send({ version: 1, text: APPROVED[n - 1].text, step: n, sha256: APPROVED[n - 1].sha256 });
  const step = async (n) => (await ask(n)).said;
  /** Asks, and gives the receipt that came with the answer. */
  const receiptOf = async (n) => { const { said, headers } = await ask(n); assert.equal(said, 200); return headers["x-copilot-receipt"]; };
  const tell = async (n, receipt, more) => { const { said, text } = await send({ version: 1, step: n, sha256: APPROVED[n - 1].sha256, receipt, ...more }); return said === 200 ? text : said; };
  const stop = () => { for (const one of [outer, gateway, inner, sender]) one.stop(); };
  /** New parts on the same ledger, with a provider that would answer. */
  const again = () => { stop(); return rig(t, { directory: at, sent }); };
  return { at, sent, lost, senderLog, gatewayLog, send, step, receiptOf, tell, again };
}
const each = async (rehearsal) => [await rehearsal.step(1), await rehearsal.step(2), await rehearsal.step(3)];
const NOTHING_MORE = ["stopped", "stopped", "stopped"];
const known = ({ ms, ...entry }) => { assert.equal(typeof ms, "number"); return entry; };

for (const [boundary, heard] of [["sender", "unavailable"], ["browser", "lost"]]) {
  test(`a verified answer that is lost after the ${boundary} lets nothing follow, also after a restart`, async (t) => {
    const first = await rig(t, { loseAt: boundary });
    assert.equal(await first.step(1), heard);
    assert.deepEqual(first.lost, [200], "the answer was right, and got as far as this boundary");
    const again = await first.again();
    const said = await each(again);
    t.diagnostic(`after the restart: ${said.join(" ")}; provider requests: ${again.sent.length}`);
    assert.deepEqual([said, again.sent], [NOTHING_MORE, [APPROVED[0].text]]);
  });
}

test("a disk that fails after the provider was asked: both logs say that it was sent, and nothing follows", async (t) => {
  const first = await rig(t, { answer: (request, at) => { chmodSync(at, 0o500); return right(request); } });
  assert.equal(await first.step(1), "stopped");
  t.diagnostic(`gateway: ${JSON.stringify(first.gatewayLog)}`);
  t.diagnostic(`sender: ${JSON.stringify(first.senderLog)}`);
  chmodSync(first.at, 0o700);  // It works again, which must not matter.
  const again = await first.again();
  const said = await each(again);
  t.diagnostic(`after the restart: ${said.join(" ")}; provider requests: ${again.sent.length}`);
  assert.deepEqual([said, again.sent], [NOTHING_MORE, [APPROVED[0].text]]);
  // These were refused before anything was sent, and are told apart from the first.
  for (const log of [again.gatewayLog, again.senderLog]) assert.deepEqual(log.map(({ outcome, sent }) => [outcome, sent]), Array(3).fill(["stopped", false]));
  assert.deepEqual(first.senderLog.map(known), [{ outcome: "stopped", status: 409, sent: true, step: 1,
    reply: { model: "gpt-5.4-mini-2026-03-17", input_tokens: 1, output_tokens: 1, total_tokens: 2, outputCount: 1, outputTypes: ["message"] } }]);
  assert.deepEqual(first.gatewayLog.map(({ outcome, status, sent }) => ({ outcome, status, sent })), [{ outcome: "stopped", status: 409, sent: true }]);
});

/** Until the test ends, a disk that takes only the beginning of an event, or that cannot promise to keep it. */
function failing(t, state, how = "short") {
  const { writeSync: write, fsyncSync: sync } = fs;
  let concerned = false;
  fs.writeSync = (file, data, ...rest) => {
    concerned = String(data).includes(`"${state}"`);
    return concerned && how === "short" ? write(file, String(data).slice(0, 20)) : write(file, data, ...rest);
  };
  if (how === "sync") fs.fsyncSync = (file) => { if (concerned) throw new Error("EIO"); sync(file); };
  syncBuiltinESMExports();
  const works = () => { Object.assign(fs, { writeSync: write, fsyncSync: sync }); syncBuiltinESMExports(); };
  t.after(works);
  return works;
}

test("a reservation of which only a part was written sends nothing", async (t) => {
  failing(t, "reserved");
  const first = await rig(t);
  const said = await first.step(1);
  t.diagnostic(`said: ${said}; written: ${readFileSync(join(first.at, "1-reserved"), "utf8")}; provider requests: ${first.sent.length}`);
  assert.deepEqual([said, first.sent], ["stopped", []]);
  for (const log of [first.gatewayLog, first.senderLog]) assert.deepEqual(log.map(({ outcome, sent }) => [outcome, sent]), [["stopped", false]]);
  const again = await first.again();
  assert.deepEqual([await each(again), again.sent], [NOTHING_MORE, []]);
});

test("three steps go in order, each after the receipt of the one before, and a receipt asks nobody", async (t) => {
  const rehearsal = await rig(t);
  const receipts = [];
  for (const n of [1, 2, 3]) {
    const receipt = await rehearsal.receiptOf(n);
    assert.match(receipt, /^[0-9a-f]{64}$/);
    receipts.push(receipt);
    assert.deepEqual(await each(rehearsal), NOTHING_MORE, "nothing goes before the receipt");
    assert.equal(await rehearsal.tell(n, receipt), `{"version":1,"acknowledged":${n}}`);
    assert.equal(rehearsal.sent.length, n);
  }
  assert.equal(new Set(receipts).size, 3);
  assert.deepEqual(rehearsal.sent, APPROVED.map(({ text }) => text));
  assert.deepEqual(await each(rehearsal), Array(3).fill("out_of_order"));
  const again = await rehearsal.again();
  assert.deepEqual([await each(again), again.sent.length], [Array(3).fill("out_of_order"), 3]);
  for (const log of [rehearsal.gatewayLog, rehearsal.senderLog]) {
    assert.equal(log.filter(({ sent }) => sent).length, 3);
    assert.deepEqual(log.filter(({ acknowledges }) => acknowledges).map(known), [1, 2, 3].map((n) => ({ outcome: "acknowledged", status: 200, sent: false, acknowledges: n })));
  }
  const written = JSON.stringify([rehearsal.gatewayLog, rehearsal.senderLog, readdirSync(rehearsal.at).map((name) => readFileSync(join(rehearsal.at, name), "utf8"))]);
  for (const receipt of receipts) assert.ok(!written.includes(receipt), "a receipt is neither logged nor stored");
});

test("a receipt that is made up, malformed, of another step or already used changes nothing", async (t) => {
  const rehearsal = await rig(t);
  const other = "0".repeat(64);
  assert.equal(await rehearsal.tell(1, other), "stale_receipt", "before anything was sent");
  const first = await rehearsal.receiptOf(1);
  for (const [name, expected, n, receipt, more] of [
    ["made up", "stale_receipt", 1, other], ["of another step", "stale_receipt", 2, first],
    ["too short", "invalid_request", 1, first.slice(1)], ["in capitals", "invalid_request", 1, "A".repeat(64)], ["no text", "invalid_request", 1, [first]],
    ["missing", "invalid_request", 1, undefined], ["with words", "invalid_request", 1, first, { text: APPROVED[0].text }], ["of another version", "invalid_request", 1, first, { version: 2 }],
    ["with the hash of another step", "not_approved", 1, first, { sha256: APPROVED[1].sha256 }], ["of a fourth step", "not_approved", 1, first, { step: 4 }],
  ]) {
    assert.equal(await rehearsal.tell(n, receipt, more), expected, name);
    assert.equal(await rehearsal.step(2), "stopped", name);
  }
  assert.deepEqual(readdirSync(rehearsal.at).sort(), ["0-approved", "1-reserved", "2-answered"]);
  assert.equal(await rehearsal.tell(1, first), '{"version":1,"acknowledged":1}', "the right one still counts");
  assert.equal(await rehearsal.tell(1, first), "stale_receipt", "and once");
  await rehearsal.receiptOf(2);
  assert.equal(await rehearsal.tell(2, first), "stale_receipt", "nor does it count for the next step");
  assert.equal(await rehearsal.step(3), "stopped");
  assert.equal(rehearsal.sent.length, 2);
});

test("a receipt from before a restart, or for another approval, is stale", async (t) => {
  const before = await rig(t);
  const receipt = await before.receiptOf(1);
  const after = await before.again();
  assert.equal(await after.tell(1, receipt), "stale_receipt");
  assert.deepEqual([await each(after), after.sent.length], [NOTHING_MORE, 1]);

  const [one, two] = [await rig(t), await rig(t)];
  const kept = await one.receiptOf(1);
  await two.receiptOf(1);
  assert.equal(await two.tell(1, kept), "stale_receipt", "of another rehearsal");
  // The ledger is exchanged under a sender that runs.
  for (const name of readdirSync(one.at)) rmSync(join(one.at, name));
  cpSync(two.at, one.at, { recursive: true });
  assert.equal(await one.tell(1, kept), "stopped");
  assert.deepEqual([await each(one), one.sent.length], [NOTHING_MORE, 1]);
});

for (const state of ["answered", "acknowledged"]) for (const how of ["short", "sync"]) {
  test(`${state} that is not certainly on the disk (${how}) lets nothing follow, also after a restart`, async (t) => {
    const works = failing(t, state, how);
    const first = await rig(t);
    if (state === "answered") assert.equal(await first.step(1), "stopped");
    else {
      const receipt = await first.receiptOf(1);
      assert.equal(await first.tell(1, receipt), "stopped");
      works();
      assert.equal(await first.tell(1, receipt), "stale_receipt", "it is not tried again");
    }
    works();
    assert.equal(await first.step(2), "stopped");
    for (const log of [first.gatewayLog, first.senderLog]) assert.deepEqual([log[0].sent, log.at(-1).sent], [true, false]);
    const again = await first.again();
    assert.deepEqual([await each(again), again.sent.length], [NOTHING_MORE, 1]);
  });
}

// The whole file can already be read while its sync, or that of the directory, has not ended and can still fail.
for (const [what, nth] of [["file", 1], ["directory", 2]]) {
  test(`a second sender sends nothing while the acknowledgement of the first is not synced (${what}), nor after that failed`, async (t) => {
    const first = await rig(t);
    const receipt = await first.receiptOf(1);
    const second = () => {
      const { stdout, stderr } = spawnSync(process.execPath, [new URL("second.js", import.meta.url).pathname, first.at, "2"], { encoding: "utf8", timeout: 20_000 });
      assert.equal(stderr, "");
      return JSON.parse(stdout);
    };
    const { writeSync: write, fsyncSync: sync } = fs;
    let written = false, syncs = 0, meanwhile;
    fs.writeSync = (file, data, ...rest) => { written ||= String(data).includes('"acknowledged"'); return write(file, data, ...rest); };
    fs.fsyncSync = (file) => {
      if (!written || (syncs += 1) !== nth) return sync(file);
      assert.match(readFileSync(join(first.at, "3-acknowledged"), "utf8"), /"state":"acknowledged","step":1}$/);
      meanwhile = second(); // In a process of its own, while this one waits for the disk.
      throw new Error("EIO");
    };
    const works = () => { Object.assign(fs, { writeSync: write, fsyncSync: sync }); syncBuiltinESMExports(); };
    t.after(works);
    syncBuiltinESMExports();
    assert.equal(await first.tell(1, receipt), "stopped");
    works();
    assert.deepEqual(meanwhile, ["stopped", []], "while it waits");
    assert.deepEqual(second(), ["stopped", []], "after it failed");
    const again = await first.again();
    assert.deepEqual([await each(again), again.sent.length], [NOTHING_MORE, 1]);
  });
}
