// SPDX-License-Identifier: Apache-2.0
// The live mode of docs/adr/0007-live-sender.md, with a stand-in for the provider: the rules of a rehearsal, and that
// neither can be taken for the other.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { provision } from "../sender/ledger.js";
import { createSender } from "../sender/server.js";
import { askSender, tellSender } from "../src/sender.js";
import { code, completed, wire, envelope, KEY, reply, slots, start } from "./support.js";

const FRONTEND = process.env.FRONTEND ?? "/frontend";
const { requests: APPROVED } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
const ANSWERS = [envelope(), envelope({ intent: "refuse", slots: slots(), reason: "unsafe" }), envelope({ intent: "explain", slots: slots(), topic: "assessment" })];
const rehearsed = (step) => ({ version: 1, text: APPROVED[step - 1].text, step, sha256: APPROVED[step - 1].sha256 });
const live = (step) => ({ ...rehearsed(step), mode: "live" });

async function rig(t, mode = "live", heard = () => {}) {
  const directory = mkdtempSync(join(tmpdir(), "live-")), asked = [];
  provision(directory);
  const transport = async ({ body }) => {
    heard({ body });
    const { input } = JSON.parse(body);
    asked.push(input);
    return reply(completed(JSON.stringify(wire(ANSWERS[APPROVED.findIndex(({ text }) => text === input)]))));
  };
  const sender = createSender({ directory, key: KEY, transport, log: () => {} });
  await new Promise((resolve) => { sender.listen(0, "127.0.0.1", resolve); });
  t.after(() => { sender.closeAllConnections(); sender.close(); });
  const at = `http://127.0.0.1:${sender.address().port}`;
  const gateway = await start(t, undefined, { mode, ask: askSender(`${at}/send`), tell: tellSender(`${at}/received`) });
  return { ...gateway, asked, post: (body) => gateway.send({ body: JSON.stringify(body) }) };
}

test("three live requests go in order, once each, and say that they are live", async (t) => {
  const gateway = await rig(t);
  for (const step of [1, 2, 3]) {
    const got = await gateway.post(live(step));
    assert.deepEqual([got.status, got.headers["x-copilot-mode"], JSON.parse(got.text)], [200, "live", ANSWERS[step - 1]]);
    assert.equal(code(await gateway.post(live(step % 3 + 1))), "stopped", "nothing goes before the acknowledgement");
    const said = await gateway.post({ version: 1, step, sha256: APPROVED[step - 1].sha256, receipt: got.headers["x-copilot-receipt"] });
    assert.deepEqual([said.status, said.headers["x-copilot-mode"], said.text], [200, "live", `{"version":1,"acknowledged":${step}}`]);
  }
  for (const step of [1, 2, 3]) assert.equal(code(await gateway.post(live(step))), "out_of_order");
  assert.deepEqual(gateway.asked, APPROVED.map(({ text }) => text));
});

test("what a person confirmed as a rehearsal is never sent live, nor the other way round", async (t) => {
  const real = await rig(t);
  for (const body of [rehearsed(1), { ...rehearsed(1), mode: "rehearsal" }, { ...rehearsed(1), mode: true }, { version: 1, text: APPROVED[0].text }, { version: 1, text: APPROVED[0].text, mode: "live" }]) {
    const got = await real.post(body);
    assert.deepEqual([got.status, code(got)], [400, "invalid_request"], JSON.stringify(body));
  }
  const rehearsal = await rig(t, "rehearsal");
  assert.equal(code(await rehearsal.post(live(1))), "invalid_request");
  assert.deepEqual([real.asked, rehearsal.asked], [[], []]);
  assert.equal(code(await real.post({ ...live(1), text: "Set the angle of attack to 0 degrees." })), "not_approved");
});

test("a gateway that is off says so to every kind of request", async (t) => {
  const gateway = await start(t, undefined, { mode: "disabled", ask: undefined });
  for (const body of [live(1), rehearsed(1), { version: 1, text: APPROVED[0].text }]) {
    const got = await gateway.send({ body: JSON.stringify(body) });
    assert.deepEqual([got.status, code(got), got.headers["x-copilot-mode"]], [503, "disabled", "disabled"]);
  }
});

test("the page shows a person the very bytes that the provider gets, and its live request is taken", async (t) => {
  const { STEPS } = await import(`${FRONTEND}/src/copilot/contract.ts`);
  const shown = JSON.parse(readFileSync(`${FRONTEND}/src/copilot/outgoing.json`, "utf8"));
  const sent = [];
  const gateway = await rig(t, "live", ({ body }) => { sent.push(body); });
  for (const { step, text, sha256 } of STEPS) {
    // As openai.ts of the page writes them.
    const got = await gateway.post({ version: 1, text, step, sha256, mode: "live" });
    assert.equal(got.status, 200);
    await gateway.post({ version: 1, step, sha256, receipt: got.headers["x-copilot-receipt"] });
    const outgoing = JSON.stringify({ ...shown, input: text });
    assert.equal(outgoing, sent.at(-1));
    assert.deepEqual([createHash("sha256").update(outgoing).digest("hex"), Buffer.byteLength(outgoing)], [APPROVED[step - 1].sha256, APPROVED[step - 1].bytes]);
  }
  assert.equal(sent.length, 3);
});
