// SPDX-License-Identifier: Apache-2.0
// What has become of each approved request, in one directory. An event is a file of its own that is made
// once and never changed, so two processes cannot both make it. The files have to be exactly the
// beginning of EVENTS. Anything else, or a step that was not acknowledged, stops everything for good.
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PLAN } from "../src/plan.js";
import { Failure } from "../src/failure.js";

const EVENTS = [{ state: "approved" }, ...PLAN.flatMap(({ step }) => ["reserved", "answered", "acknowledged"].map((state) => ({ state, step })))];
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

/** Makes the file of an event, which must not exist. All of it is on the disk before this returns. */
function add(directory, index, approval) {
  using(openSync(join(directory, nameOf(index)), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600), (file) => {
    const event = Buffer.from(JSON.stringify({ approval, ...EVENTS[index] }));
    try {
      // A full disk can take only the beginning, and that is no error.
      if (writeSync(file, event) !== event.length) throw new Error("Only a part was written");
      fsyncSync(file);
      using(openSync(directory, O_RDONLY | O_DIRECTORY), fsyncSync);
    } catch (error) {
      // What may not be on the disk must not count later, because it could be read as if it were.
      ftruncateSync(file, 0);
      throw error;
    }
  });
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
    if (known) return { approval, count: names.length };
  } catch { /* Missing or unreadable is the same as wrong. */ }
  throw new Failure("stopped");
}

/** Between two steps there is the approval, and three events for each step before. */
function between(directory) {
  const { approval, count } = read(directory);
  if (count % 3 !== 1) throw new Failure("stopped");
  return { approval, count, step: (count + 2) / 3 };
}

function record(directory, index, approval) {
  try {
    add(directory, index, approval);
  } catch { // Somebody else has it, or nobody can say what is on the disk now.
    throw new Failure("stopped");
  }
}

/** The step that may be sent next, or the number after the last. */
export const next = (directory) => between(directory).step;

/** Takes the step for one attempt, before anything of it is sent. Gives the approval that it belongs to. */
export function reserve(directory, step) {
  const { approval, count, step: expected } = between(directory);
  if (expected !== step || count >= EVENTS.length) throw new Failure("out_of_order");
  record(directory, count, approval);
  return approval;
}

/** The event has to be the very next one of the same approval. */
const following = (state) => (directory, step, approval) => {
  const index = EVENTS.findIndex((one) => one.state === state && one.step === step);
  const found = read(directory);
  if (found.approval !== approval || found.count !== index) throw new Failure("stopped");
  record(directory, index, approval);
};
/** Only after the one expected answer. It lets nothing follow. */
export const answered = following("answered");
/** Only after the page has said that it got this answer. Now the next step may go. */
export const acknowledged = following("acknowledged");

/** Makes an approval in an empty directory, and gives its ID. Nothing else ever makes one. */
export function provision(directory) {
  if (readdirSync(directory).length > 0) throw new Error("The ledger is not empty. It was left as it is.");
  const approval = randomUUID();
  add(directory, 0, approval);
  return approval;
}
