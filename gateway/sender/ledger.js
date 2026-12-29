// SPDX-License-Identifier: Apache-2.0
// What has become of each approved request, in one directory. An event is a file of its own that is made
// once and never changed, so two processes cannot both make it. The files have to be exactly the
// beginning of EVENTS. Anything else, or a step that did not finish, stops everything for good.
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PLAN } from "../src/plan.js";
import { Failure } from "../src/failure.js";

const EVENTS = [{ state: "approved" }, ...PLAN.flatMap(({ step }) => [{ state: "reserved", step }, { state: "done", step }])];
const nameOf = (index) => `${index}-${EVENTS[index].state}`;
const ID = /^\{"approval":"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})",/;
const { O_CREAT, O_DIRECTORY, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_WRONLY } = constants;

function using(file, work) {
  try {
    return work(file);
  } finally {
    closeSync(file);
  }
}

/** Makes the file of an event, which must not exist. It is on the disk before this returns. */
function add(directory, index, approval) {
  using(openSync(join(directory, nameOf(index)), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600), (file) => {
    writeSync(file, JSON.stringify({ approval, ...EVENTS[index] }));
    fsyncSync(file);
  });
  using(openSync(directory, O_RDONLY | O_DIRECTORY), fsyncSync);
}

const textOf = (directory, name) => using(openSync(join(directory, name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK), (file) => {
  const found = fstatSync(file);
  if (!found.isFile() || found.size > 256) throw new Error("Not an event");
  return readFileSync(file, "utf8");
});

/** The approval and how many events there are. */
function read(directory) {
  try {
    const names = readdirSync(directory).sort();
    const approval = ID.exec(textOf(directory, nameOf(0)))[1];
    const known = names.length <= EVENTS.length && names.every((name, i) =>
      name === nameOf(i) && textOf(directory, name) === JSON.stringify({ approval, ...EVENTS[i] }));
    // Before each request there is the approval, and two events for each one that was sent.
    if (known && names.length % 2 === 1) return { approval, count: names.length };
  } catch { /* Missing or unreadable is the same as wrong. */ }
  throw new Failure("stopped");
}

/** The step that may be sent next, or the number after the last. */
export const next = (directory) => (read(directory).count + 1) / 2;

/** Takes the step for one attempt, before anything of it is sent. */
export function reserve(directory, step) {
  const { approval, count } = read(directory);
  if ((count + 1) / 2 !== step || count >= EVENTS.length) throw new Failure("out_of_order");
  try {
    add(directory, count, approval);
  } catch { // Somebody else has it, or nobody can say what is on the disk now.
    throw new Failure("stopped");
  }
}

/** Only after the one expected answer. The step before it has to be the last event. */
export function finish(directory, step) {
  const index = 2 * step;
  try {
    add(directory, index, ID.exec(textOf(directory, nameOf(index - 1)))[1]);
  } catch {
    throw new Failure("stopped");
  }
}

/** Makes an approval in an empty directory, and gives its ID. Nothing else ever makes one. */
export function provision(directory) {
  if (readdirSync(directory).length > 0) throw new Error("The ledger is not empty. It was left as it is.");
  const approval = randomUUID();
  add(directory, 0, approval);
  return approval;
}
