// SPDX-License-Identifier: Apache-2.0
// Drives the served workbench in a real Chromium and checks the evidence of single runs and the
// comparison of two, from the choice of the runs to the charts and images.
//
// recorded  Every API answer is a recorded one from tests/data, given by the browser itself.
// isolated  The answers come from a temporary API that has the archived results only.
// live      The answers come from the API that is running. Nothing is stored there. Only a late
//           answer or an outage is staged, by holding or refusing the browser's own request.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import type { Artifact, Assessment, Case, Comparison, Run } from "../../src/api/client";
import {
  accessible, type Answer, type Asked, base, BASELINE, Browser, check, COMPARED, contentOf, equal, EXECUTED, get, is, listed, live,
  mode, number, observe, post, records, report, sleep,
} from "./browser.ts";
import { explained, quotesPair, quotesRun, withholds } from "./explained.ts";
import { type Inspected, inspected } from "./inspect.ts";

const TIMEOUT = 30_000;

// --- What the page shows. These functions run in the page. ---

type Shown = {
  reference: string | null;
  other: string | null;
  outcome: "asking" | "compared" | "withheld" | "error" | null;
  /** The exact values of the table: reference, other, difference, relative difference or a remark. */
  cl: string[];
  cd: string[];
  /** The two run IDs under each chart. */
  charts: string[][];
  images: string[];
};

function look(): Shown {
  const query = new URLSearchParams(location.search);
  const texts = (selector: string, root: ParentNode = document) =>
    [...root.querySelectorAll(selector)].map((e) => e.textContent);
  const table = [...document.querySelectorAll("table")].find((t) => t.caption?.textContent.startsWith("Differences,"));
  const row = (name: string) => {
    const found = [...table?.querySelectorAll("tbody tr") ?? []].find((r) => r.querySelector("th")?.textContent.startsWith(name));
    return [...found?.querySelectorAll("td") ?? []].map((cell) => (cell.querySelector("small") ?? cell).textContent);
  };
  const status = document.querySelector("#outcome + [role=status]")?.textContent ?? "";
  return {
    reference: query.get("reference"),
    other: query.get("other"),
    outcome: status.startsWith("Asking") ? "asking" : status.startsWith("Compared.") ? "compared"
      : status.startsWith("Comparison withheld") ? "withheld"
      : document.querySelector("[aria-labelledby=outcome] [role=alert]") ? "error" : null,
    cl: row("Cl"),
    cd: row("Cd"),
    charts: [...document.querySelectorAll(".overlays figure")].map((f) => texts(".source code:not(.hash)", f)),
    images: [...document.querySelectorAll(".field-side img")].map((i) => i.getAttribute("alt") ?? ""),
  };
}

type Watched = { look: () => Shown; seen: string[] };
/** Note everything the page ever shows, after each change and before it is painted. */
function watch(looks: () => Shown): void {
  const watched: Watched = { look: looks, seen: [] };
  Object.assign(globalThis, { watched });
  new MutationObserver(() => {
    const now = JSON.stringify(looks());
    if (watched.seen.at(-1) !== now) watched.seen.push(now);
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
}

// --- The runs ---

const ARCHIVED_0 = "35d712be-6eb8-5abb-ba9a-23f6bff55631";
const ARCHIVED_5 = "a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5";
const FAILED = "bcb6cf97-0c6f-56b9-acaf-7103c28dfadd";
const SYNTHETIC = "7d28c584-1c74-4f99-ae0a-c3a13c4ee54b";
const SYNTHETIC_UNCONVERGED = "0e5b768b-dd2f-460a-a1ae-e7bfd0a2e453";
// The two runs that the real solver made for v0.3.0, docs/release-verification-v0.3.0.md. They are
// in one installation only, and nothing takes their place anywhere else.
const EXECUTED_0 = "0385b9c6-ed25-456c-9913-fc71b8a28693";
const EXECUTED_5 = "12dac6e5-7d01-4fab-9265-194be9e7381c";
const EXECUTIONS = { [EXECUTED_0]: "7ca52e1f-8b3d-482f-a26f-15b2fc453566", [EXECUTED_5]: "bb811afa-76e6-4d55-afb8-f8f196141232" };

const runs = new Map<string, Run>();
const expected = new Map<string, Comparison>();
const nameOf = (id: string) => runs.get(id)?.archive_reference ?? `Run ${id.slice(0, 8)}`;
/** The API's current answer about a pair, against which the page is checked. */
async function answerTo(reference: string, other: string): Promise<Answer> {
  const pair = `${reference} ${other}`;
  let answer = COMPARED[pair];
  if (live) {
    const body = { reference_run_id: reference, other_run_id: other };
    const [proxied, direct] = [await post("/comparisons", body, false), await post("/comparisons", body, true)];
    check(`the proxy gives the API's answer: ${nameOf(reference)} and ${nameOf(other)}, status ${direct.status}`,
      proxied.status === direct.status && proxied.text === direct.text, proxied.text.slice(0, 200));
    answer = { status: direct.status, body: direct.body };
  }
  if (!answer) throw new Error(`No recorded answer about ${pair}`);
  if (answer.status === 200) expected.set(pair, answer.body as Comparison);
  return answer;
}

const caseOf = new Map<string, string>();
const address = (reference: string, other: string) => `/?${new URLSearchParams({
  view: "compare",
  reference_case: caseOf.get(reference) ?? "", reference,
  other_case: caseOf.get(other) ?? "", other,
})}`;

// --- Checks of the page ---

/** Whether what is shown belongs to the runs in the address, in their order, and to nothing else. */
function stale(shown: Shown): string | null {
  const { reference, other, outcome, cl, cd, charts, images } = shown;
  if (outcome !== "compared")
    return cl.length + cd.length + charts.length + images.length > 0 ? "values without an answer" : null;
  if (reference === null || other === null) return "an answer without a pair";
  const answer = expected.get(`${reference} ${other}`);
  if (answer?.status !== "compared" || !answer.differences) return "a pair that the API does not compare";
  for (const [cells, change] of [[cl, answer.differences.cl], [cd, answer.differences.cd]] as const) {
    if (!equal(cells.slice(0, 3).map(number), [change.reference, change.other, change.absolute_difference])) return "other values";
    const relative = cells[3];
    if (change.relative_difference === null ? relative !== change.relative_difference_note : number(relative) !== change.relative_difference)
      return "another relative difference";
  }
  if (!charts.every((ids) => equal(ids, [reference, other]))) return "charts of other runs";
  const ofRole = (alt: string) => alt.includes(`, Reference run, ${nameOf(reference)}, `) || alt.includes(`, Other run, ${nameOf(other)}, `);
  return images.every(ofRole) ? null : "images of other runs";
}

let watchedStates = 0;
/** Everything shown since the page was opened. Call this before leaving it. */
async function neverStale(browser: Browser, during: string): Promise<void> {
  const seen = (await browser.run(() => (globalThis as unknown as { watched: Watched }).watched.seen))
    .map((text) => JSON.parse(text) as Shown);
  watchedStates += seen.length;
  const wrong = seen.map((shown) => [stale(shown), shown] as const).filter(([why]) => why !== null);
  check(`nothing stale in any of ${seen.length} states: ${during}`, seen.length > 0 && wrong.length === 0, wrong.slice(0, 2));
}

const shownNow = (browser: Browser) => browser.run(() => (globalThis as unknown as { watched: Watched }).watched.look());
const outcome = (browser: Browser, wanted: Shown["outcome"]) =>
  browser.until(`the outcome ${wanted ?? "none"}`, (name) => (globalThis as unknown as { watched: Watched }).watched.look().outcome === name, wanted);
const drawnCharts = (browser: Browser, count = 4) =>
  browser.until(`${count} charts`, (n) => document.querySelectorAll(".overlays canvas").length === n, count);
const loadedImages = (browser: Browser, count: number) =>
  browser.until(`${count} images`, (n) => {
    const images = [...document.querySelectorAll<HTMLImageElement>(".field-side img")];
    return images.length === n && images.every((i) => i.complete && i.naturalWidth > 0);
  }, count);
/** The pairs that were asked for, from one place in the list of requests on. */
const posts = (browser: Browser, from: number) => browser.asked.slice(from).filter((r) => r.method === "POST").map((r) => r.pair);

/** Whether each chart has the colours of both runs in its pixels. */
const painted = (browser: Browser) => browser.run(() =>
  [...document.querySelectorAll<HTMLCanvasElement>(".overlays canvas")].map((canvas) => {
    const { data } = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? { data: [] };
    const count = (r: number, g: number, b: number) => {
      let found = 0;
      for (let i = 0; i < data.length; i += 4)
        if (Math.abs((data[i] ?? 0) - r) + Math.abs((data[i + 1] ?? 0) - g) + Math.abs((data[i + 2] ?? 0) - b) < 24) found += 1;
      return found;
    };
    return { reference: count(0x0a, 0x78, 0xa6), other: count(0xc5, 0x49, 0x18) };
  }));

/** With a reading in scientific notation, whose "^" is hidden but still there to read and copy. */
async function onlyPanesScroll(browser: Browser, label: string, within = "main"): Promise<void> {
  const found = await browser.run((scope) => {
    const readout = document.querySelector(`${scope} .readout`);
    const selection = getSelection();
    if (readout) selection?.selectAllChildren(readout);
    const copied = selection?.toString() ?? "";
    selection?.removeAllRanges();
    const dialog = document.querySelector("dialog[open]");
    return {
      read: readout?.textContent ?? "",
      copied,
      page: document.documentElement.scrollHeight - innerHeight,
      dialog: dialog ? dialog.scrollHeight - dialog.clientHeight : 0,
    };
  }, within);
  observe(`${label}, reading`, found);
  check(`${label}: the reading is exact, and keeps its "^" when read aloud or copied`,
    [found.read, found.copied].every((text) => text.includes("6.00465653565 × 10^−10")), found);
  is(`${label}: with this reading only the panes scroll, not the page around them`, [found.page, found.dialog], [0, 0]);
}

// --- Scenarios ---

/** Two runs that the API compares, with everything that is shown about them. */
async function compared(browser: Browser, label: string, reference: string, other: string): Promise<Comparison> {
  const answer = (await answerTo(reference, other)).body as Comparison;
  is(`${label}: the API compares them`, [answer.status, answer.reasons], ["compared", []]);
  await outcome(browser, "compared");
  await drawnCharts(browser);
  const shown = await shownNow(browser);
  const wrong = stale(shown);
  check(`${label}: the page shows the API's values and signs`, wrong === null, { wrong, shown });
  const { cl, cd } = answer.differences ?? {};
  observe(label, {
    reference, other, api: answer.differences, page: { cl: shown.cl, cd: shown.cd },
    checks: answer.compatibility.map((c) => [c.check, c.passed]), warnings: answer.warnings.length,
  });
  const colours = await painted(browser);
  check(`${label}: each of the four charts has a curve of both runs`,
    colours.length === 4 && colours.every((c) => c.reference > 50 && c.other > 50), colours);
  is(`${label}: every chart names both runs, in order`, shown.charts, Array(4).fill([reference, other]));
  // The last recorded iteration, read in the chart with the keyboard, is what the API compared.
  const readout = await browser.run(() => {
    document.querySelector<HTMLElement>(".overlays figure .canvas")?.focus();
    return document.activeElement?.getAttribute("aria-label") ?? "";
  });
  check(`${label}: the lift chart takes the focus`, readout.startsWith("Lift coefficient, Cl, chart."), readout);
  await browser.press("End");
  const last = await browser.run(() =>
    [...document.querySelector(".overlays figure .readout")?.querySelectorAll("b") ?? []].map((b) => b.textContent));
  is(`${label}: Cl at iteration 2000 of both histories is the API's Cl`, last.map(number), [2000, cl?.reference, cl?.other]);
  await onlyPanesScroll(browser, label);
  await browser.click("Clear reading");
  check(`${label}: Cd has a relative difference`, typeof cd?.relative_difference === "number");
  return answer;
}

// What the API answered in the M10.4 review, docs/reviews/M10.4-review.md: 5° minus 0°, and reversed.
const REVIEWED = {
  cl: { reference: 6.00465653565e-10, other: 0.527213642142, absolute_difference: 0.5272136415415343, relative_difference: null },
  cd: { reference: 0.00880579891091, other: 0.0116358902154, absolute_difference: 0.002830091304489999, relative_difference: 0.32138949947898987 },
};
const REVERSED = {
  cl: { reference: 0.527213642142, other: 6.00465653565e-10, absolute_difference: -0.5272136415415343, relative_difference: -0.9999999988610582 },
  cd: { reference: 0.0116358902154, other: 0.00880579891091, absolute_difference: -0.002830091304489999, relative_difference: -0.2432208668267081 },
};
function asReviewed(label: string, { differences }: Comparison, expected: typeof REVIEWED | typeof REVERSED): void {
  const values = (of: Record<keyof typeof REVIEWED.cl, number | null> | undefined) => of &&
    [of.reference, of.other, of.absolute_difference, of.relative_difference];
  is(`${label}: exactly the values, differences and signs of the M10.4 review`,
    [values(differences?.cl), values(differences?.cd)], [values(expected.cl), values(expected.cd)]);
}

async function scenarioA(browser: Browser): Promise<Comparison> {
  await browser.open("/?view=compare");
  for (const [role, run] of [["Reference run", ARCHIVED_0], ["Other run", ARCHIVED_5]] as const) {
    await browser.choose(role, "Case", caseOf.get(run) ?? "");
    await browser.choose(role, "Run", run);
  }
  const answer = await compared(browser, "A", ARCHIVED_0, ARCHIVED_5);
  const { cl, cd } = answer.differences ?? {};
  check("A: ΔCl ≈ +0.527214, ΔCd ≈ +0.00283009, relative Cd ≈ +32.14%, no Cl ratio",
    cl?.absolute_difference.toFixed(6) === "0.527214" && cd?.absolute_difference.toFixed(8) === "0.00283009" &&
    ((cd.relative_difference ?? 0) * 100).toFixed(2) === "32.14" && cl.relative_difference === null, answer.differences);
  asReviewed("A", answer, REVIEWED);
  check("A: the page says why Cl has no ratio", (await shownNow(browser)).cl[3]?.includes("zero within") === true);
  await loadedImages(browser, 2);
  for (const quantity of ["Speed", "Velocity vectors", "Pressure"]) {
    await browser.click(quantity);
    await browser.until(`${quantity} of both runs`, (name) => {
      const images = [...document.querySelectorAll<HTMLImageElement>(".field-side img")];
      return images.length === 2 && images.every((i) => i.alt.startsWith(`${name}, `) && i.complete && i.naturalWidth > 0);
    }, quantity);
  }
  check("A: pressure, speed and vectors switch on both sides", true);
  if (live) {
    await browser.run(() => { document.querySelector("#pair-fields")?.scrollIntoView({ block: "start" }); });
    await browser.screenshot("comparison-fields");
  }
  await accessible(browser, "A");

  const layout: { width: number; sideBySide: boolean; page: boolean; main: boolean }[] = [];
  for (const width of [1440, 800, 390]) {
    await browser.size(width);
    await sleep(200);
    layout.push(await browser.run((of) => {
      const [left, right] = [...document.querySelectorAll(".field-side")].map((e) => Math.round(e.getBoundingClientRect().left));
      const [page, main] = [document.documentElement, document.querySelector("main")]
        .map((e) => e !== null && e.scrollWidth > e.clientWidth);
      return { width: of, sideBySide: left !== right, page: page === true, main: main === true };
    }, width));
  }
  await narrowTable(browser);
  await browser.size(1440);
  observe("layout, and what scrolls sideways", layout);
  is("A: images side by side at 1440 px and below each other at 800 and 390 px", layout.map((l) => l.sideBySide), [true, false, false]);
  is("A: neither the page nor its content scrolls sideways at 1440, 800 and 390 px",
    layout.map((l) => [l.page, l.main]), Array(3).fill([false, false]));
  if (live) {
    await browser.click("Final window", ".overlays > div:nth-child(1)");
    await browser.click("Final window", ".overlays > div:nth-child(2)");
    await browser.run(() => { document.querySelector("#pair-charts")?.scrollIntoView({ block: "start" }); });
    await browser.screenshot("comparison-forces", 650);
    await browser.click("Expand", ".overlays > div:nth-child(1)");
    await sleep(300);
    await browser.press("Escape");
    await browser.until("the viewer closed", () => document.querySelector("dialog[open]") === null);
    await browser.click("Expand", ".overlays ~ .overlays > div:nth-child(1)");
    await browser.screenshot("comparison-surface-cp");
    await browser.press("Escape");
  }
  await neverStale(browser, "A, choosing the runs one by one");
  return answer;
}

/** On a phone, the differences scroll in a region of their own that the keyboard reaches. */
async function narrowTable(browser: Browser): Promise<void> {
  const place = () => browser.run(() => {
    const region = document.querySelector<HTMLElement>("[role=region][aria-label='Table of differences']");
    const last = region?.querySelector("tbody tr:last-child td:last-child")?.getBoundingClientRect();
    const main = document.querySelector("main");
    if (!region || !last || !main) return null;
    const box = region.getBoundingClientRect();
    return {
      focusable: region.tabIndex === 0, scrolls: region.scrollWidth > region.clientWidth,
      inWindow: box.left >= 0 && box.right <= innerWidth, lastColumn: last.left >= box.left && last.right <= box.right + 1,
      main: main.scrollLeft, headers: region.querySelectorAll("thead th[scope=col]").length,
    };
  });
  const start = await place();
  await browser.run(() => {
    const region = document.querySelector<HTMLElement>("[role=region][aria-label='Table of differences']");
    region?.scrollIntoView({ block: "center" });
    region?.focus();
  });
  for (let i = 0; start && i < 20; i += 1) await browser.press("ArrowRight");
  await sleep(500); // Keys scroll smoothly.
  const end = await place();
  observe("differences at 390 px", { start, end });
  is("A: at 390 px the arrow keys bring the last column of the differences into view, and move nothing else", [start, end], [
    { focusable: true, scrolls: true, inWindow: true, lastColumn: false, main: 0, headers: 5 },
    { focusable: true, scrolls: true, inWindow: true, lastColumn: true, main: 0, headers: 5 },
  ]);
  await browser.screenshot("comparison-narrow", 900, 390);
}

/** The same reading in the individual view, and in its expanded chart. */
async function readingInInspect(browser: Browser): Promise<void> {
  await browser.open(`/?${new URLSearchParams({ case: caseOf.get(ARCHIVED_0) ?? "", run: ARCHIVED_0 })}`);
  await browser.until("the choice of charts", () => document.querySelector("[aria-label='Interactive charts of this run'] button") !== null);
  await browser.click("Cl history");
  for (const [label, within] of [["Inspect", "main"], ["Inspect, expanded", "dialog[open]"]] as const) {
    if (within !== "main") await browser.click("Expand", "main figure");
    await browser.until("the lift chart", (scope) => document.querySelector(`${scope} .plot canvas`) !== null, within);
    await browser.run((scope) => { document.querySelector<HTMLElement>(`${scope} .plot .canvas`)?.focus(); }, within);
    await browser.press("End");
    await onlyPanesScroll(browser, label, within);
    await ranges(browser, label, within);
  }
  await browser.press("Escape");
  await browser.click("Surface Cp");
  await browser.until("the pressure chart", () => document.querySelector("main .legend")?.textContent.includes("Lower surface") === true);
  await browser.screenshot("inspect-surface-cp");
}

/** The final window, and back to the full range with the keyboard alone. */
async function ranges(browser: Browser, label: string, within: string): Promise<void> {
  const shown = () => browser.run((scope) => document.querySelector(`${scope} .plot .range`)?.textContent ?? "", within);
  const final = "Shaded: the assessed final window, iterations 1,901 to 2,000.";
  await browser.screenshot(`${label.toLowerCase().replace(", ", "-")}-cl-history`);
  await browser.click("Final window", within);
  await browser.screenshot(`${label.toLowerCase().replace(", ", "-")}-cl-final-window`);
  is(`${label}: the final window is named, with the range it is part of`, await shown(),
    `Showing iterations 1,901 to 2,000 of 1 to 2,000. ${final}`);
  await browser.run((scope) => {
    [...document.querySelectorAll<HTMLElement>(`${scope} .tools button`)].find((b) => b.innerText === "Reset")?.focus();
  }, within);
  await browser.press("Enter");
  is(`${label}: Reset with the keyboard shows the full range, and the chart has the focus`,
    [await shown(), await browser.run((scope) => document.activeElement === document.querySelector(`${scope} .plot .canvas`), within)],
    [`Showing the full range, iterations 1 to 2,000. ${final}`, true]);
}

/** The two runs of the v0.3.0 acceptance. Only in the installation that made them. */
async function scenarioB(browser: Browser, archived: Comparison): Promise<void> {
  const missing = [EXECUTED_0, EXECUTED_5].filter((id) => !runs.has(id));
  if (missing.length > 0) {
    check("B: both executed runs are in this installation", false, missing);
    return;
  }
  await browser.open(address(EXECUTED_0, EXECUTED_5));
  const answer = await compared(browser, "B", EXECUTED_0, EXECUTED_5);
  is("B: the differences are those of the archived runs", answer.differences, archived.differences);
  asReviewed("B", answer, REVIEWED);
  const provenance = [];
  for (const id of [EXECUTED_0, EXECUTED_5] as const) {
    const run = runs.get(id);
    const items = await listed<Artifact>(`/runs/${id}/artifacts`);
    is(`B: ${id} was executed by the packaged solver, and is not a fixture`,
      [run?.origin, run?.status, run?.exit_code, run?.execution_id, run?.provenance.statement],
      ["executed", "COMPLETED", 0, EXECUTIONS[id], "The installed solver matches its OpenFOAM package."]);
    const files = [];
    for (const a of items.filter(({ name }) => /^assessment\/(history|wall)-\d\.csv$/.test(name))) {
      const content = await contentOf(a);
      const sha256 = createHash("sha256").update(content).digest("hex");
      const archive = createHash("sha256").update(readFileSync(`${BASELINE}/data/${a.name.replace("assessment/", "")}`)).digest("hex");
      files.push({ name: a.name, sha256, recorded: a.sha256 === sha256, sameAsBaseline: archive === sha256 });
    }
    check(`B: the CSV files of ${id} have their recorded hashes`, files.length === 2 && files.every((f) => f.recorded), files);
    provenance.push({
      run: id, execution: run?.execution_id, origin: run?.origin, solver: run?.solver_version, image: run?.environment_image,
      manifest: run?.input_manifest_sha256, started: run?.started_at, completed: run?.completed_at,
      plan: run?.provenance.plan_sha256, statement: run?.provenance.statement, artifacts: items.length, files,
    });
  }
  observe("B provenance", provenance);
  const sides = await browser.run(() => [...document.querySelectorAll<HTMLElement>(".field-side")].map((e) => e.innerText));
  check("B: no field image is recorded, and none of another run is shown",
    sides.length === 2 && sides.every((s) => s.includes("No pressure or velocity image is recorded")) &&
    (await shownNow(browser)).images.length === 0, sides);
  await browser.run(() => { document.querySelector("main")?.scrollTo(0, 0); });
  await browser.screenshot("comparison");
  await neverStale(browser, "B");
}

async function withheld(browser: Browser, label: string, reference: string, other: string, answer: Comparison): Promise<void> {
  await outcome(browser, "withheld");
  const listed = await browser.run(() => ["Reasons for withholding", "Failed checks"].map((name) =>
    [...document.querySelectorAll(`ul[aria-label="${name}"] li`)].map((li) => li.textContent)));
  is(`${label}: withheld, with every reason of the API`, [answer.status, listed[0]], ["withheld", answer.reasons]);
  is(`${label}: every failed check is listed`, listed[1]?.length, answer.compatibility.filter((c) => !c.passed).length);
  const summary = await browser.run(() => [...document.querySelectorAll(".withheld.outcome > p, .run-states li")].map((e) => e.textContent));
  check(`${label}: the summary counts every reason, and gives the states of both runs`, summary.length === 4 &&
    summary[1]?.startsWith(`${answer.reasons.length} reason`) === true && summary.slice(2).every((s) =>
    ["Execution: ", "Numerical convergence: ", "Physical validation: "].every((state) => s.includes(state))), summary);
  const shown = await shownNow(browser);
  const text = await browser.run(() => document.querySelector("main")?.innerText ?? "");
  check(`${label}: no coefficient, difference, chart or image`, stale(shown) === null && answer.differences === null &&
    !/0\.527|32\.14|0\.0116|0\.0088/.test(text) && await browser.run(() => document.querySelector("main canvas, main img") === null), shown);
  observe(label, { reference, other, reasons: answer.reasons, failedChecks: listed[1] });
}

async function scenarioC(browser: Browser): Promise<void> {
  for (const [label, reference, other] of [["C", FAILED, ARCHIVED_5], ["C reversed", ARCHIVED_5, FAILED]] as const) {
    const answer = (await answerTo(reference, other)).body as Comparison;
    await browser.open(address(reference, other));
    await withheld(browser, label, reference, other, answer);
    if (label === "C") {
      await accessible(browser, "C");
      await browser.run(() => { document.querySelector("main")?.scrollTo(0, 0); });
      await browser.screenshot("comparison-withheld", 735);
    }
    await neverStale(browser, label);
  }
}

async function scenarioD(browser: Browser): Promise<void> {
  // The API refuses this pair with an error. Also asked of the real API in the live mode.
  const same = await answerTo(ARCHIVED_5, ARCHIVED_5);
  is("D same run: the API answers 422 same_run", [same.status, (same.body as { error: { code: string } }).error.code], [422, "same_run"]);
  await browser.open(address(ARCHIVED_5, ARCHIVED_5));
  await outcome(browser, "error");
  const alert = await browser.run(() => document.querySelector<HTMLElement>("[aria-labelledby=outcome] [role=alert]")?.innerText ?? "");
  check("D same run: shown as an error with status, message and code, not as withheld",
    ["status 422", "Choose two different runs.", "same_run"].every((t) => alert.includes(t)), alert);
  observe("D same run", { status: same.status, body: same.body });
  await neverStale(browser, "D same run");
  if (live) return; // The rest needs runs that no real installation should hold.

  const incompatible = structuredClone(COMPARED[`${ARCHIVED_0} ${ARCHIVED_5}`]?.body) as Comparison;
  incompatible.status = "withheld";
  incompatible.differences = null;
  incompatible.reasons = ["Runs are not comparable: same_mesh_definition failed"];
  for (const c of incompatible.compatibility) c.passed = c.check !== "same_mesh_definition";
  const removed = COMPARED[`${ARCHIVED_0} ${SYNTHETIC} evidence-removed`]?.body as Comparison;
  for (const [label, reference, other, answer] of [
    ["D synthetic", ARCHIVED_0, SYNTHETIC, null],
    ["D both synthetic", SYNTHETIC_UNCONVERGED, SYNTHETIC, null],
    ["D missing evidence", ARCHIVED_0, SYNTHETIC, removed],
    // The API cannot produce this one, because every supported case has the same mesh.
    ["D incompatible, edited answer", ARCHIVED_0, ARCHIVED_5, incompatible],
  ] as const) {
    browser.stage = (request) => request.pair && answer ? { status: 200, body: answer } : undefined;
    await browser.open(address(reference, other));
    await withheld(browser, label, reference, other, answer ?? (await answerTo(reference, other)).body as Comparison);
    if (label.includes("synthetic") || label.includes("missing"))
      check(`${label}: labelled as synthetic test data`, await browser.run(() => document.querySelector(".synthetic-notice") !== null));
  }
  browser.stage = () => undefined;
}

/** Returns the pairs that each phase asked for, in order. */
async function scenarioE(browser: Browser): Promise<(string | null)[]> {
  const [forward, reverse, failed] = [`${ARCHIVED_0} ${ARCHIVED_5}`, `${ARCHIVED_5} ${ARCHIVED_0}`, `${FAILED} ${ARCHIVED_5}`];
  await answerTo(ARCHIVED_0, ARCHIVED_5);
  await answerTo(ARCHIVED_5, ARCHIVED_0);
  const cleared = async (what: string) => {
    const { outcome: now, ...shown } = await shownNow(browser);
    check(`E: ${what} clears values, charts and images before the next answer`,
      now === "asking" && [shown.cl, shown.cd, shown.charts, shown.images].every((v) => v.length === 0), { now, shown });
  };
  const holding = async (what: string, test: (held: Asked[]) => boolean) => {
    for (const start = Date.now(); !test(browser.held); await sleep(10))
      if (Date.now() - start > TIMEOUT) throw new Error(`Never asked for: ${what}`);
  };

  // Reversed: held first, so that the time without an answer can be seen.
  await browser.open(address(ARCHIVED_0, ARCHIVED_5));
  await outcome(browser, "compared");
  await loadedImages(browser, 2);
  const beforeSwap = browser.asked.length;
  browser.stage = (request) => request.pair ? "hold" : undefined;
  await browser.click("Swap");
  await holding("the reverse", (held) => held.length === 1);
  await cleared("a swap");
  const swapped = posts(browser, beforeSwap);
  is("E: a swap asks the API again, once, in the new order", swapped, [reverse]);
  const [first] = browser.held.splice(0);
  browser.stage = () => undefined;
  if (first) await browser.release(first);
  const answer = await compared(browser, "E reversed", ARCHIVED_5, ARCHIVED_0);
  await loadedImages(browser, 2);
  asReviewed("E reversed", answer, REVERSED);
  const { cl, cd } = answer.differences ?? {};
  check("E: the reversed answer has the opposite signs and its own ratios",
    (cl?.absolute_difference ?? 0) < 0 && (cd?.absolute_difference ?? 0) < 0 && ((cd?.relative_difference ?? 0) * 100).toFixed(2) === "-24.32" &&
    cl?.relative_difference !== null, answer.differences);

  // Three swaps that are each asked for, then some faster than their runs can be looked up, then
  // another run. Every answer is still on its way, and then they arrive in the opposite order.
  const beforeRapid = browser.asked.length;
  browser.stage = (request) => request.pair ? "hold" : undefined;
  for (let i = 1; i <= 3; i += 1) {
    await browser.click("Swap");
    await holding(`swap ${i}`, (held) => held.length === i);
  }
  for (let i = 0; i < 4; i += 1) await browser.click("Swap");
  await browser.choose("Reference run", "Case", caseOf.get(FAILED) ?? "");
  await browser.choose("Reference run", "Run", FAILED);
  await holding("the last pair", (held) => held.at(-1)?.pair === failed);
  const asked = posts(browser, beforeRapid);
  check("E: rapid switches ask for each pair in turn, the last one last", equal(asked.slice(0, 3), [forward, reverse, forward]) &&
    asked.slice(3, -1).every((pair) => pair === forward || pair === reverse), asked);
  await cleared("a rapid switch");
  const late = browser.held.splice(0).reverse();
  browser.stage = () => undefined;
  const used = [];
  for (const request of late) used.push(await browser.release(request));
  await outcome(browser, "withheld");
  await sleep(300);
  check("E: only the answer about the last pair counts", (await shownNow(browser)).outcome === "withheld", used);
  observe("E rapid", { asked: posts(browser, beforeRapid), stillWaitedFor: used.toReversed() });
  await neverStale(browser, "E, swapped, switched rapidly and answered late");

  // Refresh, an error, a retry without an API, and a retry that succeeds.
  await browser.open(address(ARCHIVED_0, ARCHIVED_5));
  await loadedImages(browser, 2);
  const beforeRefresh = browser.asked.length;
  browser.stage = (request) => request.pair ? "hold" : undefined;
  await browser.click("Refresh");
  await holding("the refresh", (held) => held.length === 1);
  await cleared("a refresh");
  browser.held.splice(0);
  browser.stage = (request) => request.pair
    ? { status: 503, body: { error: { code: "database_unavailable", message: "Staged by the test.", details: [] } } } : undefined;
  await browser.click("Refresh");
  await outcome(browser, "error");
  check("E: an error replaces the comparison", stale(await shownNow(browser)) === null);
  browser.stage = (request) => request.pair ? "offline" : undefined;
  await browser.click("Try again", "[aria-labelledby=outcome]");
  await browser.until("the outage", () => document.body.innerText.includes("The comparison could not be requested."));
  check("E: a missing API is reported, without values", stale(await shownNow(browser)) === null);
  browser.stage = () => undefined;
  await browser.click("Try again", "[aria-labelledby=outcome]");
  await outcome(browser, "compared");
  await loadedImages(browser, 2);
  const refreshed = posts(browser, beforeRefresh);
  is("E: a refresh and each retry ask the API again", refreshed, Array(4).fill(forward));

  // An image that arrives after its pair is gone.
  const isImage = await imageTest(ARCHIVED_5, "pressure-aoa5.png");
  browser.stage = (request) => isImage(request) ? "hold" : request.pair === reverse ? "offline" : undefined;
  await browser.click("Refresh");
  await outcome(browser, "compared");
  await holding("the image", (held) => held.length === 1);
  await loadedImages(browser, 1);
  await browser.click("Swap");
  await outcome(browser, "error");
  for (const request of browser.held.splice(0)) await browser.release(request);
  await sleep(300);
  is("E: an image that arrives after a swap is not shown", (await shownNow(browser)).images, []);
  browser.stage = () => undefined;
  await browser.run(() => { history.back(); });
  await outcome(browser, "compared");
  await loadedImages(browser, 2);
  const back = await shownNow(browser);
  check("E: going back shows the first pair again", back.reference === ARCHIVED_0 && stale(back) === null, back);
  if (runs.has(EXECUTED_0)) {
    // Equal numbers, so only the names and images can tell these pairs apart.
    await browser.run((path) => { history.pushState(null, "", path); dispatchEvent(new PopStateEvent("popstate")); }, address(EXECUTED_0, EXECUTED_5));
    await outcome(browser, "compared");
    await drawnCharts(browser);
    const now = await shownNow(browser);
    check("E: the executed pair with the same numbers keeps no chart or image of the archived one",
      stale(now) === null && now.charts.length === 4 && now.images.length === 0, now);
  }
  await neverStale(browser, "E, refreshed, failed, retried, late image and back");
  return [...swapped, ...asked, ...refreshed];
}

async function imageTest(run: string, name: string): Promise<(request: Asked) => boolean> {
  const items = await listed<Artifact>(`/runs/${run}/artifacts`);
  const id = items.find((a) => a.name.endsWith(name))?.id;
  if (!id) throw new Error(`No ${name}`);
  return (request) => request.path === `/artifacts/${id}/content`;
}

/** Every file of the two real executions, as it is on this computer, against its recorded hash. */
async function executedFiles(): Promise<void> {
  if (EXECUTED === null) {
    console.log("--     B: the original files of the two executions are not here. Their CSV files equal the archived ones.");
    return;
  }
  for (const id of [EXECUTED_0, EXECUTED_5]) {
    const files = await listed<Artifact>(`/runs/${id}/artifacts`);
    const wrong = files.filter(({ relative_path, sha256 }) =>
      createHash("sha256").update(readFileSync(`${EXECUTED}/${relative_path ?? ""}`)).digest("hex") !== sha256);
    check(`B: all ${files.length} original files of ${id} have their recorded hashes`, files.length === 85 && wrong.length === 0, wrong);
  }
}

// --- All of it ---

await report("evidence", async () => {
  for (const { id } of await listed<Case>("/cases"))
    for (const run of await listed<Run>(`/runs?case_id=${id}`)) {
      runs.set(run.id, run);
      caseOf.set(run.id, id);
    }
  const before = live ? await records() : "";
  // This page may only read and compare. Anything else is stopped before it leaves the browser.
  const browser = await Browser.open({ writes: false, script: `(${watch.toString()})(${look.toString()})` });
  const hasExecuted = [EXECUTED_0, EXECUTED_5].every((id) => runs.has(id));
  const archived = await scenarioA(browser);
  await readingInInspect(browser);
  const single = (id: string, angle: 0 | 5): Inspected => ({
    run: runs.get(id) as Run, caseId: caseOf.get(id) ?? "", angle, files: true,
  });
  await inspected(browser, single(ARCHIVED_0, 0));
  await inspected(browser, single(ARCHIVED_5, 5));
  await inspected(browser, { ...single(FAILED, 0), files: false });
  if (hasExecuted) {
    await executedFiles();
    await inspected(browser, single(EXECUTED_0, 0));
    await inspected(browser, single(EXECUTED_5, 5));
  }
  if (mode === "isolated") console.log("--     B: this temporary API has no executed run. Use recorded answers, or the live mode.");
  else await scenarioB(browser, archived);
  await scenarioC(browser);
  await explained(browser, {
    label: "run", address: `/?${new URLSearchParams({ case: caseOf.get(ARCHIVED_5) ?? "", run: ARCHIVED_5 })}`,
    asks: "Explain the assessment", right: quotesRun(await get<Assessment>(`/runs/${ARCHIVED_5}/assessment`)),
  });
  await explained(browser, {
    label: "compared", address: address(ARCHIVED_0, ARCHIVED_5), asks: "Explain the comparison", right: quotesPair(archived),
  });
  await explained(browser, {
    label: "withheld", address: address(FAILED, ARCHIVED_5), asks: "Why was the comparison withheld?",
    right: withholds((await answerTo(FAILED, ARCHIVED_5)).body as Comparison),
  });
  is("no error, warning or policy violation in the console before D", browser.complaints, []);
  // The files of the recorded synthetic run were not kept, which the browser reports as an error.
  // The mode "outcomes" draws such files.
  if (mode === "recorded") await inspected(browser, { ...single(SYNTHETIC, 5), files: false });
  await scenarioD(browser);
  const beforeE = browser.asked.length;
  const askedInE = await scenarioE(browser);
  const all = browser.asked;
  const audited = posts(browser, beforeE);
  let next = 0;
  for (const pair of audited) if (pair === askedInE[next]) next += 1;
  is("the requests checked below include every comparison that E asked for", next, askedInE.length);
  const writes = all.filter((r) => r.method !== "GET" && !(r.method === "POST" && r.url === `${base}/api/v1/comparisons`));
  is("the page only reads and asks for comparisons", writes, []);
  is("the page asks nobody but its own server", all.filter((r) => !r.url.startsWith(`${base}/`) && !r.url.startsWith("blob:")).map((r) => r.url), []);
  observe("requests", { comparisons: all.filter((r) => r.pair).length, all: all.length });
  observe("states watched", watchedStates);
  if (live) check("the API lists the same records as before", await records() === before);
});
