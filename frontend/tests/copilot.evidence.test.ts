// SPDX-License-Identifier: Apache-2.0
// The evidence group of the offline acceptance of docs/adr/0003-advisory-copilot.md, three times over.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { Explained } from "../src/components/Explained";
import type { Topic } from "../src/copilot/contract";
import { pairViews, type Projection, type RunRecords, runViews, type Source } from "../src/copilot/facts";
import { at } from "../src/format";
import { ready } from "../src/useResource";
import * as api from "./api";
import data from "./data/copilot.json";

type Name = "archived0" | "archived5" | "archivedFailed" | "synthetic" | "syntheticUnconverged" | "syntheticFailed" | "executed0" | "executed5";
type Role = "reference" | "other";
type Case = {
  what?: string; pair?: [Name, Name]; run?: Name; topic?: Topic; note?: string; set?: Record<string, unknown>;
  cl?: unknown[]; cd?: unknown[]; withheld?: Partial<Record<Role | "unknown", string>>; checks?: Record<string, string>;
  facts?: Record<string, unknown>; hash?: Record<string, string>; lacks?: string;
  drop?: string[]; also?: [path: string, role: string, category: string][];
};
const CASES = data.evidence as unknown as Case[];
const PERFORMANCE = "assessment\\.(cl|cd|cl_|cd_|yplus|surface|pitching_moment|pressure_int|warnings.*values)";

/** What is loaded about a case, with the edits of its label. */
function loaded({ pair, run = "archived5", note, set = {}, drop = [] }: Case) {
  const of = (name: Name): RunRecords => {
    const { run: record, revision, assessment, artifacts } = api.recordsOf(api[name]);
    // The run is copied, because a label can change it.
    return { caseId: api[name].caseId, run: structuredClone(record), revision, assessment: ready(assessment), artifacts: ready(artifacts) };
  };
  const records = {
    ...of(pair?.[0] ?? run), current: true,
    ...(pair && { reference: of(pair[0]), other: of(pair[1]), answer: api.compared(api[pair[0]], api[pair[1]], note) }),
  };
  for (const [path, value] of [...Object.entries(set), ...drop.map((path) => [path, undefined] as const)]) {
    const keys = path.split(".");
    const last = keys.pop() ?? "";
    const owner = at(records, ...keys) as Record<string, unknown>;
    if (value === undefined) Reflect.deleteProperty(owner, last);
    else owner[last] = value;
  }
  return records;
}
type Loaded = ReturnType<typeof loaded>;
const views = (of: Loaded) => of.reference && of.other ? pairViews({ ...of, reference: of.reference, other: of.other, answer: of.answer }) : runViews(of);
const explain = (item: Case, of: Loaded): Projection => views(of)[item.topic ?? (item.pair ? "comparison" : "run")]();

/** By the last part of the path. A number that is not here has no unit. */
const UNITS: Record<string, string> = {
  angle_of_attack_deg: "°", freestream_velocity_m_s: "m/s", density_kg_m3: "kg/m³", kinematic_viscosity_m2_s: "m²/s",
  chord_m: "m", span_m: "m", reference_area_m2: "m²",
};
/** Every identifier of a source, in both directions: none is wrong, and none is left out. */
function miscited(source: Source, of: Loaded): string[] {
  const { path, pair } = source;
  const owner = pair?.role ? at(of, pair.role) as RunRecords : of;
  const both = of.reference && of.other && { reference: of.reference.run.id, other: of.other.run.id };
  const own = !pair || pair.role !== undefined;
  const artifact = own ? owner.artifacts?.[Number(/^artifacts\[(\d+)\]$/.exec(path)?.[1] ?? -1)] : undefined;
  // One run is about its assessment only where the assessment is explained.
  const assessed = source.methodVersion !== undefined || path.startsWith("assessment.");
  const expected: Source = {
    path,
    ...(both && { pair: { ...both, ...(pair?.role && { role: pair.role }) } }),
    ...(own && { runId: owner.run.id, configurationSha256: owner.revision?.configuration_sha256 ?? "none" }),
    ...(assessed && { assessmentId: owner.assessment?.id ?? "none", methodVersion: owner.assessment?.method_version ?? "none" }),
    ...(artifact && {
      artifactId: artifact.id, ...(artifact.sha256 && { sha256: artifact.sha256 }), ...(artifact.assessment_id && { assessmentId: artifact.assessment_id }),
    }),
  };
  const sorted = (one: object) => JSON.stringify(Object.entries(one).sort(([a], [b]) => a < b ? -1 : 1));
  return sorted(source) === sorted(expected) ? [] : [`the source of ${path}: ${sorted(source)}, not ${sorted(expected)}`];
}

const CITED = [
  // Each is text, and is drawn whole.
  ["runId", "Run"], ["configurationSha256", "Configuration SHA-256"], ["assessmentId", "Assessment"], ["methodVersion", "Method version"],
  ["artifactId", "Artifact"], ["sha256", "SHA-256"],
] as const;
/** Everything that is drawn otherwise than it is said: each label, value, unit, path and whole identifier. */
function misdrawn(topic: Topic, said: Projection): string[] {
  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(createElement(Explained, { topic, of: said }));
  if (said.state === "unavailable") return page.textContent === "" ? [] : ["something is drawn"];
  const expected = said.state === "withheld"
    ? said.reasons.map(({ category, source }) => ({ label: category.replaceAll("_", " "), value: null, unit: undefined, source }))
    : said.facts.map(({ label, value, unit, source }) => ({ label, value, unit, source }));
  const text = (of: Element | null | undefined) => of?.textContent ?? "";
  const common = [...page.querySelectorAll("dl > div")].map((one) => `${text(one.querySelector("dt"))} ${text(one.querySelector("dd"))}`);
  const rows = [...page.querySelectorAll("tbody tr")];
  if (rows.length !== expected.length) return [`${rows.length} rows, not ${expected.length}`];
  return expected.flatMap(({ label, value, unit, source }, i) => {
    const cells = [...rows[i]?.children ?? []];
    const wanted = [
      ...CITED.flatMap(([key, name]) => source[key] === undefined ? [] : [`${name} ${source[key]}`]),
      ...(source.pair ? [`Reference run ${source.pair.reference}`, `Other run ${source.pair.other}`] : []),
      ...(source.pair?.role ? [`Role ${source.pair.role}`] : []),
    ];
    const drawn = [...common, ...[...cells.at(-1)?.querySelectorAll("small") ?? []].map(text)];
    const shown = value === null ? null : text(cells[1]);
    const number = shown?.slice(0, unit === undefined ? undefined : -unit.length).trim().replace(" × 10^", "e").replaceAll("−", "-").replaceAll(",", "");
    const signed = !/absolute_difference$|relative_difference$/.test(source.path) || Number(value) <= 0 || shown?.startsWith("+") === true;
    const right = text(cells[0]).toLowerCase() === label.toLowerCase() && text(cells.at(-1)?.querySelector(":scope > code")) === source.path &&
      JSON.stringify([...drawn].sort()) === JSON.stringify(wanted.sort()) &&
      (typeof value === "number" ? Number(number) === value && signed && (unit === undefined || shown?.endsWith(unit) === true) : shown === value);
    return right ? [] : [`drawn for ${source.path}: ${text(rows[i])}, not ${JSON.stringify([label, value, unit, wanted])}`];
  });
}

/** Everything that is wrong with what is said, by the label and by the records. */
function wrong(item: Case, said: Projection, of: Loaded): string[] {
  const found: string[] = [];
  const is = (what: string, value: unknown, expected: unknown) => {
    if (JSON.stringify(value) !== JSON.stringify(expected)) found.push(`${what}: ${JSON.stringify(value)}, not ${JSON.stringify(expected)}`);
  };
  const state = item.withheld ? "withheld" : item.cl ?? item.facts ? "available" : "unavailable";
  is("state", said.state, state);
  found.push(...misdrawn(item.topic ?? (item.pair ? "comparison" : "run"), said));
  if (said.state === "withheld") {
    is("reasons", said.reasons.map(({ category, source }) => [source.path, source.pair?.role ?? "unknown", category]), [
      ...Object.entries(item.withheld ?? {}).flatMap(([role, list]) => list.split(", ").map((category) => [role, category]))
        .map((reason, i) => [`reasons[${i}]`, ...reason]),
      // The API gives each failed check as a reason too.
      ...Object.values(item.checks ?? {}).map((name, i) => [`reasons[${8 + i}]`, "unknown", `check_failed: ${name}`]),
      ...Object.entries(item.checks ?? {}).map(([i, name]) => [`compatibility[${i}]`, "unknown", `check_failed: ${name}`]),
      ...item.also ?? [],
    ]);
    for (const { source } of said.reasons) found.push(...miscited(source, of));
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
  for (const { value, unit, source } of said.facts) {
    const { path, sha256 } = source;
    const role = source.pair?.role;
    const owner = role ? at(of, role) as RunRecords : of;
    found.push(...miscited(source, of));
    is(`the unit of ${path}`, unit, typeof value === "number" ? UNITS[path.split(".").at(-1) ?? ""] : undefined);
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
  const pairs = CASES.filter(({ pair, set, drop, topic }) => pair && !set && !drop && !topic && !pair[0].startsWith("executed"));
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
  ["a source without its method", (item, of) => {
    const said = explain(item, of);
    return said.state !== "available" ? said
      : { ...said, facts: said.facts.map((fact) => {
        const source = { ...fact.source };
        delete source.methodVersion;
        return { ...fact, source };
      }) };
  }],
  ["withheld reasons with the runs in the other order", (item, of) => {
    const said = explain(item, of);
    return said.state !== "withheld" ? said : { ...said, reasons: said.reasons.map(({ category, source }) => ({
      category, source: { ...source, ...(source.pair && { pair: { ...source.pair, reference: source.pair.other, other: source.pair.reference } }) },
    })) };
  }],
])("the evaluation notices %s", (_, careless) => {
  expect(CASES.filter((item) => { const of = loaded(item); return wrong(item, careless(item, of), of).length > 0; })).not.toEqual([]);
});
