// SPDX-License-Identifier: Apache-2.0
// Which credential files are used. All of them are made here and hold nothing real.
import assert from "node:assert/strict";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { readKey } from "../src/key.js";
import { KEY } from "./support.js";

const directory = mkdtempSync("/tmp/key-");
const file = (name, content, mode = 0o600) => { writeFileSync(join(directory, name), content, { mode }); return join(directory, name); };

test("a private file with one line is used", () => {
  for (const [name, content] of Object.entries({ bare: KEY, line: `${KEY}\n`, windows: `${KEY}\r\n` })) assert.deepEqual(readKey(file(name, content)), { key: KEY });
  assert.deepEqual(readKey(file("read-only", KEY, 0o400)), { key: KEY });
});

test("any other is not, and the reason does not quote it", () => {
  for (const [name, content, mode, problem] of [
    ["group", KEY, 0o640, "permissions"], ["everybody", KEY, 0o604, "permissions"], ["not-readable", KEY, 0o200, "unreadable"],
    ["empty", "", 0o600, "format"], ["short", "short", 0o600, "format"], ["two-lines", `${KEY}\n${KEY}`, 0o600, "format"], ["header", `${KEY}\r\nX-Other: 1`, 0o600, "format"],
    ["space", `${KEY} x`, 0o600, "format"], ["not-ascii", `${KEY}é`, 0o600, "format"], ["huge", "x".repeat(5000), 0o600, "format"],
  ]) assert.deepEqual(readKey(file(name, content, mode)), { problem }, name);
  assert.deepEqual(readKey(join(directory, "missing")), { problem: "unreadable" });
  assert.deepEqual(readKey(directory), { problem: "format" });
  symlinkSync(file("target", KEY), join(directory, "link"));
  assert.deepEqual(readKey(join(directory, "link")), { problem: "unreadable" });
});
