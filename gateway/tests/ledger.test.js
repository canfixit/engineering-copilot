// SPDX-License-Identifier: Apache-2.0
// What the sender remembers. It has to hold across processes, and refuse whatever it does not know.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { finish, next, provision, reserve } from "../sender/ledger.js";

const empty = () => mkdtempSync(join(tmpdir(), "ledger-"));
const provisioned = () => { const at = empty(); return { at, approval: provision(at) }; };
const why = (work) => { try { return work(); } catch (error) { return error.code; } };

test("three steps go in order, each once, and then nothing does", () => {
  const { at } = provisioned();
  for (const step of [1, 2, 3]) {
    assert.equal(next(at), step);
    for (const other of [1, 2, 3, 4]) if (other !== step) assert.equal(why(() => reserve(at, other)), "out_of_order");
    reserve(at, step);
    assert.equal(why(() => reserve(at, step)), "stopped");
    finish(at, step);
  }
  assert.equal(next(at), 4);
  for (const step of [1, 2, 3, 4]) assert.equal(why(() => reserve(at, step)), "out_of_order");
});

test("a step that did not finish stops everything", () => {
  const { at } = provisioned();
  reserve(at, 1);
  for (const work of [() => next(at), () => reserve(at, 1), () => reserve(at, 2)]) assert.equal(why(work), "stopped");
});

test("only the approval and the state are kept, for the owner alone", () => {
  const { at, approval } = provisioned();
  assert.match(approval, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  reserve(at, 1);
  finish(at, 1);
  assert.deepEqual(Object.fromEntries(readdirSync(at).sort().map((name) => [name, readFileSync(join(at, name), "utf8")])), {
    "0-approved": `{"approval":"${approval}","state":"approved"}`,
    "1-reserved": `{"approval":"${approval}","state":"reserved","step":1}`,
    "2-done": `{"approval":"${approval}","state":"done","step":1}`,
  });
});

test("provisioning is explicit, and never replaces or repairs anything", () => {
  const at = empty();
  for (const work of [() => next(at), () => reserve(at, 1), () => next(join(at, "missing"))]) assert.equal(why(work), "stopped");
  assert.deepEqual(readdirSync(at), []);
  provision(at);
  assert.throws(() => provision(at), /not empty/);
  const other = empty();
  writeFileSync(join(other, "0-approved"), "");
  assert.throws(() => provision(other), /not empty/);
  assert.throws(() => provision(join(at, "missing")));
});

test("whatever is damaged, missing, unknown or of another approval stops it", () => {
  const cases = {
    "no approval": (at) => { rmSync(join(at, "0-approved")); },
    "an empty approval": (at) => { writeFileSync(join(at, "0-approved"), ""); },
    "half an approval": (at) => { writeFileSync(join(at, "0-approved"), '{"approval":"'); },
    "no ID": (at) => { writeFileSync(join(at, "0-approved"), '{"approval":"x","state":"approved"}'); },
    "more in the approval": (at) => { writeFileSync(join(at, "0-approved"), readFileSync(join(at, "0-approved"), "utf8").replace("}", ',"more":1}')); },
    "a lost reservation": (at) => { rmSync(join(at, "1-reserved")); },
    "a damaged reservation": (at) => { writeFileSync(join(at, "1-reserved"), ""); },
    "another approval": (at) => { writeFileSync(join(at, "2-done"), readFileSync(join(at, "2-done"), "utf8").replace(/"[0-9a-f-]{36}"/, '"0b0f9a53-6a0e-4c51-9d8e-2f6c1d7ab901"')); },
    "an unknown file": (at) => { writeFileSync(join(at, "notes"), ""); },
    "a later step only": (at) => { writeFileSync(join(at, "5-reserved"), "{}"); },
    "a directory": (at) => { rmSync(join(at, "2-done")); mkdirSync(join(at, "2-done")); },
    "a link": (at) => { rmSync(join(at, "2-done")); symlinkSync("1-reserved", join(at, "2-done")); },
  };
  for (const [name, damage] of Object.entries(cases)) {
    const { at } = provisioned();
    reserve(at, 1);
    finish(at, 1);
    assert.equal(next(at), 2);
    damage(at);
    assert.deepEqual([why(() => next(at)), why(() => reserve(at, 2))], ["stopped", "stopped"], name);
  }
});

test("of many processes at the same moment, one gets the step", async () => {
  const { at } = provisioned();
  const code = `import { reserve } from "${new URL("../sender/ledger.js", import.meta.url)}";
    process.stdin.once("data", () => { try { reserve(process.argv[1], 1); console.log("got it"); } catch (error) { console.log(error.code); } process.exit(); });
    console.log("ready");`;
  const all = Array.from({ length: 12 }, () => spawn(process.execPath, ["--input-type=module", "-e", code, at]));
  const said = all.map((one) => { let text = ""; one.stdout.on("data", (data) => { text += data; }); return () => text; });
  while (!said.every((text) => text().includes("ready"))) await new Promise((r) => { setTimeout(r, 10); });
  const ended = all.map((one) => new Promise((resolve) => { one.on("close", resolve); }));
  for (const one of all) one.stdin.write("go");
  await Promise.all(ended);
  const results = said.map((text) => text().replace("ready", "").trim());
  assert.deepEqual([results.filter((r) => r === "got it").length, results.filter((r) => r === "stopped").length], [1, 11]);
});
