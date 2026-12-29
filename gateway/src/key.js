// SPDX-License-Identifier: Apache-2.0
import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";

/** `{ key }`, or `{ problem }` in one fixed word. Never says what the file has in it. */
export function readKey(path) {
  let file;
  try {
    // Never follows a link and never waits for a pipe.
    file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const found = fstatSync(file);
    if (!found.isFile() || found.size > 1024) return { problem: "format" };
    if ((found.mode & 0o077) !== 0) return { problem: "permissions" };
    const key = readFileSync(file, "latin1").replace(/\r?\n$/, "");
    return /^[\x21-\x7e]{20,512}$/.test(key) ? { key } : { problem: "format" };
  } catch {
    return { problem: "unreadable" };
  } finally {
    if (file !== undefined) closeSync(file);
  }
}
