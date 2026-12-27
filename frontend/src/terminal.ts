// SPDX-License-Identifier: Apache-2.0
// What a person can type at a terminal. This is text to read. The workbench runs none of it, and
// has no part in the approval that scripts/run-case.sh asks for.
import { isId } from "./shape";

const COMMANDS = {
  prepare: (executionId: string) => `scripts/worker.sh prepare ${executionId}`,
  run: (executionId: string) => `scripts/worker.sh run ${executionId}`,
  recover: () => "scripts/worker.sh recover",
};
export type Step = keyof typeof COMMANDS;

/** Null for anything that is not the ID of an execution, so that no other text is ever offered. */
export function commandFor(step: Step, executionId: string): string | null {
  return isId(executionId) ? COMMANDS[step](executionId) : null;
}
