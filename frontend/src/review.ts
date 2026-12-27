// SPDX-License-Identifier: Apache-2.0
// What has to be in view before anyone decides about a configuration: the two stored
// configurations, and the differences the API gave. If they do not fit together, nothing is shown.
import type { Proposal, Revision } from "./api/client";
import { isComplete, isRecorded } from "./configuration";
import { textAt } from "./format";
import { type Setting, settingsOf } from "./settings";

export type Reviewed = {
  /** What the API compared with when it checked the proposal. Null for the first of a case. */
  base: Revision | null;
  proposed: Revision;
  changed: Setting[];
  same: Setting[];
  /** The rendered input files, by their hashes, whether they change or not. */
  files: Setting[];
};

const isFile = ({ path }: Setting) => path.startsWith("input_sha256/");
/** The API writes a quantity as two fields, its value and its unit. Here it is one setting. */
const covers = ({ path }: Setting, field: string) => field === path || field.startsWith(`${path}/`);

export function reviewOf(of: Proposal, stored: Revision[]): Reviewed | { problem: string } {
  const { proposed_revision: proposed, validation, differences } = of;
  if (!proposed || !validation || !differences || proposed.id !== of.proposed_revision_id || !isComplete(of))
    return { problem: "The API did not give everything that has to be reviewed." };
  const base = of.base_revision_id === null ? null : stored.find((r) => r.id === of.base_revision_id);
  if (!base && base !== null)
    return { problem: `The revision it was compared with, ${of.base_revision_id ?? ""}, is not among those of this case.` };
  if (base && !isRecorded(base.configuration))
    return { problem: `The revision it was compared with, ${base.id}, is incomplete.` };
  const defaulted = (validation.defaulted_parameters as unknown[]).map((name) => `physical/${String(name)}`);
  const settings = settingsOf(base?.configuration, proposed.configuration)
    .map((s) => defaulted.includes(s.path) ? { ...s, group: `${s.group}, template default` } : s);
  const fields = differences.map((d) => textAt(d, "field"));
  const agree = fields.every((field) => field !== null && settings.some((s) => covers(s, field))) &&
    settings.every((s) => s.same !== fields.some((field) => field !== null && covers(s, field)));
  if (!agree) return { problem: "The differences that the API gave are not those between the two stored configurations." };
  const values = settings.filter((s) => !isFile(s));
  return {
    base,
    proposed,
    changed: values.filter((s) => !s.same),
    same: values.filter((s) => s.same),
    files: settings.filter(isFile),
  };
}
