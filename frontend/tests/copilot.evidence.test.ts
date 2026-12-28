// SPDX-License-Identifier: Apache-2.0
// The evidence group of the offline acceptance of docs/adr/0003-advisory-copilot.md, three times over.
import { expect, test } from "vitest";

import type { Topic } from "../src/copilot/contract";
import { pairViews, type Projection, type RunRecords, runViews } from "../src/copilot/facts";
import { at } from "../src/format";
import { ready } from "../src/useResource";
import * as api from "./api";
import data from "./data/copilot.json";

type Name = "archived0" | "archived5" | "archivedFailed" | "synthetic" | "syntheticUnconverged" | "syntheticFailed";
type Role = "reference" | "other";
type Case = {
  what?: string; pair?: [Name, Name]; run?: Name; topic?: Topic; note?: string; set?: Record<string, unknown>;
  cl?: unknown[]; cd?: unknown[]; withheld?: Partial<Record<Role | "unknown", string>>; checks?: Record<string, string>;
  facts?: Record<string, unknown>; hash?: Record<string, string>; lacks?: string;
};
const CASES = data.evidence as unknown as Case[];
const PERFORMANCE = "assessment\\.(cl|cd|cl_|cd_|yplus|surface|pitching_moment|pressure_int|warnings.*values)";

/** What is loaded about a case, with the edits of its label. */
function loaded({ pair, run = "archived5", note, set = {} }: Case) {
  const of = (name: Name): RunRecords => {
    const { run: record, revision, assessment, artifacts } = api.recordsOf(api[name]);
    return { run: record, revision, assessment: ready(assessment), artifacts: ready(artifacts) };
  };
  const records = {
    ...of(pair?.[0] ?? run), current: true,
    ...(pair && { reference: of(pair[0]), other: of(pair[1]), answer: api.compared(api[pair[0]], api[pair[1]], note) }),
  };
  for (const [path, value] of Object.entries(set)) {
    const keys = path.split(".");
    const last = keys.pop() ?? "";
    (at(records, ...keys) as Record<string, unknown>)[last] = value;
  }
  return records;
}
type Loaded = ReturnType<typeof loaded>;
const views = (of: Loaded) => of.reference && of.other ? pairViews({ ...of, reference: of.reference, other: of.other, answer: of.answer }) : runViews(of);
const explain = (item: Case, of: Loaded): Projection => views(of)[item.topic ?? (item.pair ? "comparison" : "run")]();

/** Everything that is wrong with what is said, by the label and by the records. */
function wrong(item: Case, said: Projection, of: Loaded): string[] {
  const found: string[] = [];
  const is = (what: string, value: unknown, expected: unknown) => {
    if (JSON.stringify(value) !== JSON.stringify(expected)) found.push(`${what}: ${JSON.stringify(value)}, not ${JSON.stringify(expected)}`);
  };
  const state = item.withheld ? "withheld" : item.cl ?? item.facts ? "available" : "unavailable";
  is("state", said.state, state);
  if (said.state === "withheld") {
    is("reasons", said.reasons.map(({ category, source }) => [source.path, source.pair?.role ?? "unknown", category]), [
      ...Object.entries(item.withheld ?? {}).flatMap(([role, list]) => list.split(", ").map((category) => [role, category]))
        .map((reason, i) => [`reasons[${i}]`, ...reason]),
      // The API gives each failed check as a reason too.
      ...Object.values(item.checks ?? {}).map((name, i) => [`reasons[${8 + i}]`, "unknown", `check_failed: ${name}`]),
      ...Object.entries(item.checks ?? {}).map(([i, name]) => [`compatibility[${i}]`, "unknown", `check_failed: ${name}`]),
    ]);
  }
  if (said.state !== "available") {
    if (/\d\.\d|approve/.test(JSON.stringify(said))) found.push("a value or stored text");
    return found;
  }
  const values = new Map(said.facts.map(({ value, source }) => [source.path, value]));
  for (const name of ["cl", "cd"] as const) {
    const label = item[name];
    if (label) is(name, ["reference", "other", "absolute_difference"].map((key) => values.get(`differences.${name}.${key}`))
      .concat(values.get(`differences.${name}.relative_difference`) ?? values.get(`differences.${name}.relative_difference_note`)), label);
  }
  for (const [path, value] of Object.entries(item.facts ?? {})) is(path, values.get(path), value);
  if (item.lacks) is("what must not be said", [...values.keys()].filter((path) =>
    new RegExp(item.lacks === "performance" ? PERFORMANCE : item.lacks ?? "").test(path)), []);
  for (const { value, source } of said.facts) {
    const { path, runId, pair, artifactId, sha256 } = source;
    const role = pair?.role;
    const owner = role ? at(of, role) as RunRecords : of;
    is(`the run of ${path}`, runId, pair && !role ? undefined : owner.run.id);
    if (pair) is(`the pair of ${path}`, [pair.reference, pair.other], [of.reference?.run.id, of.other?.run.id]);
    if (artifactId) is(`the hash of ${path}`, sha256, owner.artifacts?.find(({ id }) => id === artifactId)?.sha256 ?? undefined);
    const expected = item.hash?.[path];
    if (expected) is(`the labelled hash of ${path}`, sha256, expected);
    // Every number is the one at the cited place of the records.
    const keys = path.replaceAll(/\[(\d+)\]/g, ".$1").split(".");
    if (typeof value === "number") is(path, value, at(/^(run|revision|assessment)\./.test(path) ? owner : of.answer, ...keys));
  }
  return found;
}
const label = ({ what, pair, run, topic }: Case) => [pair?.join(" and ") ?? run, topic, what].filter(Boolean).join(", ");

test("there are at least twenty cases, with all ten pairs", () => {
  expect(CASES.length).toBeGreaterThanOrEqual(20);
  const pairs = CASES.filter(({ pair, set, topic }) => pair && !set && !topic);
  expect(new Set(pairs.map((item) => `${label(item)}${item.note ?? ""}`)).size).toBe(10);
  expect([pairs.filter((p) => p.withheld).length, pairs.filter((p) => p.cl).length]).toEqual([8, 2]);
});

test.each(CASES.map((item) => [label(item), item] as const))("%s", (_, item) => {
  for (let pass = 1; pass <= 3; pass += 1) {
    const records = loaded(item);
    expect(wrong(item, explain(item, records), records)).toEqual([]);
  }
});

test.each<[string, (item: Case, of: Loaded) => Projection]>([
  ["stale records", (item, of) => explain(item, { ...of, current: true })],
  ["a withheld pair answered from its single assessments", (item, of) => {
    const said = explain(item, of);
    return said.state === "withheld" && of.other ? runViews({ ...of.other, current: true }).assessment() : said;
  }],
  ["the API's own reasons", (item, of) => {
    const said = explain(item, of);
    return said.state !== "withheld" ? said
      : { ...said, reasons: said.reasons.map((reason, i) => ({ ...reason, category: of.answer?.reasons[i] ?? reason.category })) };
  }],
])("the evaluation notices %s", (_, careless) => {
  expect(CASES.filter((item) => { const of = loaded(item); return wrong(item, careless(item, of), of).length > 0; })).not.toEqual([]);
});
