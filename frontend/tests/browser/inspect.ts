// SPDX-License-Identifier: Apache-2.0
// One recorded run in the Inspect view, against the API's records and the run's own CSV files:
// what is said about it, the interactive charts, and the recorded fields.
import type { Artifact, Assessment, Run } from "../../src/api/client";
import { accessible, type Browser, check, contentOf, equal, fits, get, is, known, listed, number, observe, sleep } from "./browser.ts";

/** Without `files`, only the records of the run are here, so nothing can be drawn. */
export type Inspected = { run: Run; caseId: string; angle: 0 | 5; files: boolean };
type Row = Record<string, string>;

const COLOURS = [[0x0a, 0x78, 0xa6], [0xc5, 0x49, 0x18], [0x26, 0x80, 0x4c], [0x80, 0x54, 0x9d], [0xb0, 0x7a, 0x00]];
const HISTORY = [
  ["Residuals", ["p", "Ux", "Uy", "k", "omega"]], ["Cl history", ["Cl"]], ["Cd history", ["Cd"]],
] as const;
const WALL = [["Surface Cp", "Cp"], ["Wall y+", "yPlus"]] as const;
const CHARTS = "[aria-label='Interactive charts of this run']";
const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replaceAll("_", " ");

async function rowsOf(artifact: Artifact): Promise<Row[]> {
  const [head = "", ...lines] = (await contentOf(artifact)).toString("utf8").trimEnd().split(/\r?\n/);
  const names = head.split(",");
  return lines.map((line) => Object.fromEntries(line.split(",").map((cell, i) => [names[i] ?? "", cell])));
}

/** The kept reading of the chart: its place on the x axis, and each curve with its exact value. */
async function reading(browser: Browser): Promise<{ x: number; curves: { name: string; value: number; x: number }[] }> {
  const [first, ...others] = await browser.run(() =>
    [...document.querySelectorAll("main figure .readout > span")].map((span) => {
      const value = span.querySelector("b");
      return { text: span.textContent.trim(), value: value?.textContent ?? "", exact: value?.title ?? "" };
    }));
  const x = number(first?.value);
  return {
    x,
    curves: others.map(({ text, value, exact }) => {
      const at = / at (\S+(?: × \S+)?)$/.exec(text)?.[1];
      return { name: text.slice(0, text.indexOf(value)).trim(), value: Number(exact), x: at === undefined ? x : number(at) };
    }),
  };
}

const painted = (browser: Browser) => browser.run((colours) => {
  const canvas = document.querySelector<HTMLCanvasElement>("main figure .plot canvas");
  const { data } = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
  return colours.map(([r = 0, g = 0, b = 0]) => {
    let found = 0;
    for (let i = 0; i < data.length; i += 4)
      if (Math.abs((data[i] ?? 0) - r) + Math.abs((data[i + 1] ?? 0) - g) + Math.abs((data[i + 2] ?? 0) - b) < 24) found += 1;
    return found;
  });
}, COLOURS);

async function chart(browser: Browser, name: string): Promise<void> {
  await browser.click(name, CHARTS);
  await browser.until(`the chart ${name}`, (wanted) =>
    [...document.querySelectorAll("[aria-label='Interactive charts of this run'] [aria-pressed=true]")].some((b) => b.textContent === wanted) &&
    document.querySelector("main figure .plot canvas") !== null, name);
  await browser.run(() => { document.querySelector<HTMLElement>("main figure .canvas")?.focus(); });
  await sleep(150);
}

async function histories(browser: Browser, label: string, artifact: Artifact, assessment: Assessment): Promise<void> {
  const rows = await rowsOf(artifact);
  const last = rows.length;
  const window = Number(assessment.criteria.window);
  /** What the chart says about one iteration, against that row of the file. */
  const matches = async (names: readonly string[], iteration: number) => {
    const { x, curves } = await reading(browser);
    const row = rows[iteration - 1];
    const expected = names.map((name) => ({ name, value: Number(row?.[name]), x: iteration }));
    return x === iteration && equal(curves, expected) ? null : { x, curves, expected };
  };
  for (const [name, columns] of HISTORY) {
    await chart(browser, name);
    const wrong: unknown[] = [];
    const read = async (what: string, iteration: number, names: readonly string[] = columns) => {
      const found = await matches(names, iteration);
      if (found) wrong.push([what, found]);
    };
    const colours = await painted(browser);
    await browser.press("Home");
    await read("Home", 1);
    await browser.press("ArrowRight", true);
    await read("25 on", 26);
    await browser.press("End");
    await read("End", last);
    await browser.press("ArrowLeft");
    await read("one back", last - 1);
    await browser.click("Final window", "main figure");
    await browser.run(() => { document.querySelector<HTMLElement>("main figure .canvas")?.focus(); });
    await browser.press("Home");
    await read("Home in the final window", last - window + 1);
    if (columns.length > 1) {
      await browser.click("p", "main figure [aria-label='Show or hide a curve']");
      await browser.run(() => { document.querySelector<HTMLElement>("main figure .canvas")?.focus(); });
      await browser.press("End");
      await read("without p", last, columns.slice(1));
    }
    await browser.press("0");
    await browser.press("+");
    await browser.press("Home");
    const zoomed = (await reading(browser)).x;
    if (!(zoomed > 1 && zoomed < last / 2)) wrong.push(["Home after zooming in", zoomed]);
    await browser.press("0");
    await browser.press("Home");
    await read("after a reset", 1);
    check(`${label}, ${name}: readings by keyboard are the values of the run's file, also in the final window, zoomed and reset`,
      wrong.length === 0, wrong);
    // The stub writes the same numbers for several residuals, and the first of equal curves covers the others.
    const covered = columns.filter((own, i) => columns.slice(0, i).some((earlier) => rows.every((row) => row[own] === row[earlier])));
    check(`${label}, ${name}: every curve is drawn${covered.length > 0 ? `, but for ${covered.join(", ")}, equal to another` : ""}`,
      columns.every((column, i) => covered.includes(column) || (colours[i] ?? 0) > 50), colours);
  }
}

async function surfaces(browser: Browser, label: string, artifact: Artifact, assessment: Assessment, coincide: "at 0°" | "in the stub" | null): Promise<void> {
  const rows = await rowsOf(artifact);
  const xs = [...new Set(rows.map((row) => Number(row.xc)))].sort((a, b) => a - b);
  const peak = (assessment.warnings as { code: string; message: string; values: Record<string, number> }[])
    .find((w) => w.code === "suction_peak_low_yplus");
  for (const [name, column] of WALL) {
    await chart(browser, name);
    const colours = await painted(browser);
    const wrong: unknown[] = [];
    const read = async (what: string, x: number | undefined) => {
      const found = await reading(browser);
      const own = found.curves.length === 2 && found.curves.every((curve) => rows.some((row) =>
        `${row.side ?? ""} surface` === curve.name.toLowerCase() && Number(row.xc) === curve.x && Number(row[column]) === curve.value));
      if (!own || found.x !== x) wrong.push([what, x, found]);
      return found;
    };
    await browser.press("End");
    await read("End", xs.at(-1));
    await browser.press("Home");
    await read("Home", xs[0]);
    if (peak) {
      const index = xs.indexOf(peak.values.x_over_c ?? NaN);
      for (let i = 0; i < Math.floor(index / 25); i += 1) await browser.press("ArrowRight", true);
      for (let i = 0; i < index % 25; i += 1) await browser.press("ArrowRight");
      const found = await read("the suction peak", peak.values.x_over_c);
      const upper = found.curves.find((c) => c.name === "Upper surface")?.value;
      const recorded = peak.values[column === "Cp" ? "cp_min" : "yplus"];
      if (upper === undefined || recorded === undefined || Math.abs(upper - recorded) > 1e-9 * Math.abs(recorded)) wrong.push(["peak", upper, recorded]);
      observe(`${label}, ${name} at the suction peak`, { x: found.x, upper, recorded });
    }
    check(`${label}, ${name}: readings by keyboard are the values of the run's file${peak ? ", at the recorded suction peak too" : ""}`,
      wrong.length === 0, wrong);
    const notes = await browser.run(() => [...document.querySelectorAll("main figure .plotnote")].map((e) => e.textContent));
    is(`${label}, ${name}: the recorded suction-peak warning is stated${peak ? "" : " nowhere, because there is none"}`, notes, peak ? [peak.message] : []);
    if (coincide === null) check(`${label}, ${name}: both surfaces are drawn`, colours.slice(0, 2).every((n) => n > 50), colours);
    else {
      check(`${label}, ${name}: a surface is drawn`, Math.max(...colours.slice(0, 2)) > 50, colours);
      if ((colours[1] ?? 0) <= 50) known(`${label}, ${name}: both surfaces coincide ${coincide}, and the lower one cannot be seen behind the upper one`, colours.slice(0, 2));
    }
    await browser.press("0");
    if (name === "Surface Cp") await browser.screenshot(`${label.toLowerCase().replace(/\W+/g, "-")}-cp`);
  }
}

async function fields(browser: Browser, label: string, run: Run, artifacts: Artifact[], angle: number): Promise<void> {
  const images = [["Pressure", "pressure"], ["Speed", "speed"], ["Velocity vectors", "vectors"]] as const;
  const recorded = images.flatMap(([name, file]) => {
    const artifact = artifacts.find((a) => a.name.endsWith(`/${file}-aoa${angle}.png`));
    return artifact ? [{ name, artifact }] : [];
  });
  if (recorded.length === 0) {
    const text = await browser.run(() => document.querySelector("main")?.innerText ?? "");
    check(`${label}: no field is recorded, and the page says so instead of showing one of another run`,
      text.includes("No pressure or velocity image is available for this run.") &&
      await browser.run(() => document.querySelector("main img") === null));
    return;
  }
  const wrong: unknown[] = [];
  for (const { name, artifact } of recorded) {
    await browser.click(name, "[aria-label='Recorded figures']");
    await browser.until(`the field ${name}`, (wanted) => {
      const image = document.querySelector<HTMLImageElement>("main figure img");
      return image !== null && image.alt.startsWith(`${wanted}, `) && image.complete && image.naturalWidth > 0;
    }, name);
    const found = await browser.run(() => ({
      alt: document.querySelector<HTMLImageElement>("main figure img")?.alt,
      caption: document.querySelector<HTMLElement>("main figure figcaption")?.innerText ?? "",
      hash: document.querySelector<HTMLElement>("main figure figcaption .hash")?.title,
    }));
    if (found.alt !== `${name}, ${run.archive_reference ?? ""}, archived` || !found.caption.includes(artifact.name) || found.hash !== artifact.sha256)
      wrong.push([name, found]);
  }
  check(`${label}: ${recorded.length} recorded fields, each of this run, with its file and hash`, recorded.length === 3 && wrong.length === 0, wrong);

  // The last one, enlarged and moved with the keyboard alone.
  await browser.tab("Expand", "main figure");
  await browser.press("Enter");
  await browser.until("the viewer", () => document.querySelector("dialog[open] .stage img") !== null);
  await browser.tab(`Velocity vectors, ${run.archive_reference ?? ""}, archived, zoomable picture`, "dialog[open]");
  for (const key of ["+", "+", "ArrowRight"] as const) await browser.press(key);
  await browser.until("the enlargement", () => document.querySelector("dialog[open] output")?.textContent === "225%");
  const scale = await browser.run(() => document.querySelector("dialog[open] canvas[aria-label='Colour scale of this figure']") !== null);
  await browser.press("Escape");
  await browser.until("the viewer closed", () => document.querySelector("dialog[open]") === null);
  check(`${label}: a field is expanded, enlarged with its colour scale, and closed by keyboard`, scale);
}

export async function inspected(browser: Browser, { run, caseId, angle, files }: Inspected): Promise<void> {
  const label = `Inspect ${run.archive_reference ?? `${run.origin} run ${run.id.slice(0, 8)}`}`;
  const assessment = await get<Assessment>(`/runs/${run.id}/assessment`);
  const artifacts = await listed<Artifact>(`/runs/${run.id}/artifacts`);
  await browser.open(`/?${new URLSearchParams({ case: caseId, run: run.id })}`);
  await browser.until("the run", () => {
    const states = [...document.querySelectorAll("main .state .badge")].map((e) => e.textContent);
    return states.length === 3 && !states.some((s) => s.includes("Loading")) && document.querySelector("#figures + *") !== null &&
      document.querySelector("main .loading") === null;
  });

  // Four separate statements, none of which follows from another.
  const said = await browser.run(() => ({
    origin: document.querySelector("main .heading .origin")?.textContent,
    states: [...document.querySelectorAll("main .state")].map((e) => [e.getAttribute("aria-label"), e.querySelector(".badge")?.lastChild?.textContent?.trim()]),
    values: [...document.querySelectorAll("main .metrics dd")].slice(0, 2).map((e) => e.querySelector<HTMLElement>(".number")?.title),
    text: document.querySelector("main")?.innerText ?? "",
  }));
  is(`${label}: origin, execution, convergence and physical validation are stated apart, as recorded`, [said.origin, said.states], [
    words(run.origin), [
      ["Execution", words(run.status)],
      ["Numerical convergence", words(assessment.numerical_convergence)],
      ["Physical validation", words(assessment.physical_validation_status)],
    ],
  ]);
  is(`${label}: nothing is physically validated`, assessment.physical_validation_status, "not_validated");
  if (assessment.cl === null) check(`${label}: no coefficient, and the page says so`,
    said.values.length === 0 && said.text.includes("No coefficients are reported for this run."), said.values);
  else is(`${label}: Cl and Cd are the recorded ones`, said.values, [String(assessment.cl), String(assessment.cd)]);
  const statement = {
    archived: "This application imported it and did not run it.",
    executed: "Run through this application. The installed solver matches its OpenFOAM package.",
    synthetic: "Synthetic test data, not CFD.",
  }[run.origin];
  check(`${label}: its provenance is stated`, said.text.includes(statement), said.text.slice(0, 600));
  observe(label, { run: run.id, execution: run.execution_id, said: said.states, cl: assessment.cl, cd: assessment.cd, files: artifacts.length });

  const [history, wall] = ["residual_force_history", "wall_data"].map((type) => artifacts.find((a) => a.artifact_type === type));
  const charted = await browser.run(() => [...document.querySelectorAll("[aria-label='Interactive charts of this run'] button")].map((b) => b.textContent));
  is(`${label}: exactly the charts that its files allow are offered, and what is missing is said`,
    [charted, said.text.includes("Residuals and forces cannot be charted."), said.text.includes("Cp and y+ cannot be charted.")],
    [[...history ? HISTORY : [], ...wall ? WALL : []].map(([name]) => name), !history, !wall]);
  if (!history && !wall) check(`${label}: without its data nothing is drawn`, await browser.run(() => document.querySelector("main canvas, main figure") === null));
  if (!files) return;
  await fields(browser, label, run, artifacts, angle);
  if (history) await histories(browser, label, history, assessment);
  if (wall) await surfaces(browser, label, wall, assessment, run.origin === "synthetic" ? "in the stub" : angle === 0 ? "at 0°" : null);
  if (angle === 5) {
    await accessible(browser, label);
    await fits(browser, label);
  }
}
