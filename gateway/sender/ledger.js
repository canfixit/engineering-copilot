// SPDX-License-Identifier: Apache-2.0
// What has become of each approved request, in one directory. An event is a file of its own that is made
// once and never changed. The files have to be exactly the beginning of EVENTS. Anything else, or a step that was
// not acknowledged, stops everything for good. Only one process at a time reads the ledger to add to it, so none
// can act on an event of another one that is not certainly on the disk yet.
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, ftruncateSync, openSync, readdirSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PLAN } from "../src/plan.js";
import { Failure } from "../src/failure.js";

const plan = createHash("sha256").update(PLAN.map(({ sha256 }) => sha256).join("")).digest("hex");
const EVENTS = [{ state: "approved" }, ...PLAN.flatMap(({ step }) => ["reserved", "answered", "acknowledged"].map((state) => ({ state, step })))];
/** Is there while a process changes the ledger. For every other one it is an unknown file. */
const CHANGING = "changing";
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

const syncNames = (directory) => using(openSync(directory, O_RDONLY | O_DIRECTORY), fsyncSync);

/** Makes the file of an event, which must not exist. All of it is on the disk before this returns. */
function eventBytes(index, approval, scope) {
  return Buffer.from(JSON.stringify({ approval, ...EVENTS[index], ...(index === 0 && (scope ? { diagnostic: scope } : { plan })) }));
}

function add(directory, index, approval, scope) {
  using(openSync(join(directory, nameOf(index)), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600), (file) => {
    const event = eventBytes(index, approval, scope);
    try {
      // A full disk can take only the beginning, and that is no error.
      if (writeSync(file, event) !== event.length) throw new Error("Only a part was written");
      fsyncSync(file);
      syncNames(directory);
    } catch (error) {
      // What may not be on the disk must not count later, because it could be read as if it were.
      ftruncateSync(file, 0);
      throw error;
    }
  });
}

const textOf = (directory, name) => using(openSync(join(directory, name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK), (file) => {
  const found = fstatSync(file);
  if (!found.isFile() || found.size > 512) throw new Error("Not an event");
  return readFileSync(file, "utf8");
});

/**
 * Adds the event that `decide` finds to be the next one, or nothing if it throws. No other process can do that at the
 * same time. If this one fails or is killed before the event is on the disk, CHANGING stays, and that ends the ledger.
 */
function change(directory, decide) {
  const file = join(directory, CHANGING);
  try {
    closeSync(openSync(file, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600));
  } catch { // Somebody else changes it, or did and was lost, or it cannot be written.
    throw new Failure("stopped");
  }
  let found;
  try {
    found = decide();
  } catch (error) { // It is as it was.
    unlinkSync(file);
    throw error;
  }
  try {
    syncNames(directory); // Before the event, so that not even a loss of power leaves only half of that.
    add(directory, found.count, found.approval, found.scope);
    unlinkSync(file); // If this is lost, the ledger stops, which is safe.
  } catch { // Nobody can say what is on the disk now.
    throw new Failure("stopped");
  }
  return found.approval;
}

/** The approval and how many events there are. `own` is for the process that is changing it. */
function read(directory, own = false, scope, historical = false) {
  try {
    const names = readdirSync(directory).filter((name) => !own || name !== CHANGING).sort();
    const approval = ID.exec(textOf(directory, nameOf(0)))[1];
    if (scope && (approval !== scope.id || names.length > 4)) throw new Failure("stopped");
    const known = names.length <= EVENTS.length && names.every((name, i) =>
      name === nameOf(i) && textOf(directory, name) === (historical && i === 0
        ? JSON.stringify({ approval, state: "approved" }) : eventBytes(i, approval, scope).toString()));
    if (known) return { approval, count: names.length };
  } catch { /* Missing or unreadable is the same as wrong. */ }
  throw new Failure("stopped");
}

/** Between two steps there is the approval, and three events for each step before. */
function between(directory, own, scope) {
  const { approval, count } = read(directory, own, scope);
  if (count % 3 !== 1 || (scope && count !== 1)) throw new Failure("stopped");
  return { approval, count, step: (count + 2) / 3 };
}

/** The step that may be sent next, or the number after the last. */
export const next = (directory, scope) => between(directory, false, scope).step;

/** Only the original, incomplete first request can be referenced. Never write to it. */
export function priorReservation(directory) {
  const { approval, count } = read(directory, false, undefined, true);
  if (count !== 2) throw new Failure("stopped");
  return approval;
}

export function diagnosticScope(id, prior, image) {
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
  if (![id, prior].every((value) => typeof value === "string" && uuid.test(value)) ||
    id === prior || !/^sha256:[0-9a-f]{64}$/.test(image)) throw new Failure("stopped");
  return Object.freeze({ id, prior, image, sha256: PLAN[0].sha256 });
}

/** Takes the step for one attempt, before anything of it is sent. Gives the approval that it belongs to. */
export const reserve = (directory, step, scope) => change(directory, () => {
  const { approval, count, step: expected } = between(directory, true, scope);
  if (expected !== step || count >= EVENTS.length) throw new Failure("out_of_order");
  return { approval, count };
});

/** The event has to be the very next one of the same approval. */
const following = (state) => (directory, step, approval, scope) => change(directory, () => {
  const found = read(directory, true, scope);
  if (found.approval !== approval || found.count !== EVENTS.findIndex((one) => one.state === state && one.step === step)) throw new Failure("stopped");
  return found;
});
/** Only after the one expected answer. It lets nothing follow. */
export const answered = following("answered");
/** Only after the page has said that it got this answer. Now the next step may go. */
export const acknowledged = following("acknowledged");

/** Makes an approval in an empty directory, and gives its ID. Nothing else ever makes one. */
export const provision = (directory, scope) => {
  const empty = (names) => { if (names.length > 0) throw new Error("The ledger is not empty. It was left as it is."); };
  empty(readdirSync(directory));
  return change(directory, () => {
    empty(readdirSync(directory).filter((name) => name !== CHANGING));
    return { approval: scope ? scope.id : randomUUID(), count: 0, scope };
  });
};
