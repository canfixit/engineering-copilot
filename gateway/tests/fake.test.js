// SPDX-License-Identifier: Apache-2.0
// The made-up answers for browser checks go through the same gateway as real ones would.
import assert from "node:assert/strict";
import test from "node:test";
import { fake, ANSWERS } from "../fake/transport.js";
import { provider } from "../src/openai.js";
import { code, start } from "./support.js";

const { read } = await import(`${process.env.FRONTEND ?? "/frontend"}/src/copilot/grammar.ts`);
const options = { mode: "fake", ask: provider(fake, "fake-credential-of-the-stand-in"), time: 4000 };

test("each made-up answer is the one that the workbench reads itself", async (t) => {
  const gateway = await start(t, undefined, options);
  for (const text of [...Object.keys(ANSWERS), "fake slow"]) {
    const answer = await gateway.ask(text);
    assert.deepEqual([answer.status, answer.headers["x-copilot-mode"], JSON.parse(answer.text)], [200, "fake", read(text)], text);
  }
  assert.ok(Object.keys(ANSWERS).length >= 5);
});

test("a forged answer passes here, so that the page has to refuse it", async (t) => {
  const gateway = await start(t, undefined, options);
  const answer = await gateway.ask("fake forged");
  assert.equal(answer.status, 200);
  assert.notDeepEqual(JSON.parse(answer.text), read("fake forged"));
});

test("each fault has its own code, and any other text no answer", async (t) => {
  const gateway = await start(t, undefined, options);
  for (const [text, expected] of [["fake refusal", "refused"], ["fake incomplete", "incomplete"], ["fake malformed", "invalid_reply"],
    ["fake unavailable", "unavailable"], ["anything else", "unavailable"], ["constructor", "unavailable"], ["fake timeout", "timeout"]]) {
    assert.equal(code(await gateway.ask(text)), expected, text);
  }
});
