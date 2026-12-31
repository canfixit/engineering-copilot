// SPDX-License-Identifier: Apache-2.0
// Records the silent demonstration of docs/workbench-demo.md, and plays the file to the end.
//
// The archived results of the real solver are read. The workflow between them is done in a temporary
// installation with a stub, and ends where a person would have to type an approval at a terminal.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { Artifact, Assessment, Case, Comparison, Execution, Project, Revision, Run, Template } from "../../src/api/client";
import { BASELINE, Browser, check, contentOf, equal, get, is, listed, mode, observe, out, post, report, sleep } from "./browser.ts";
import { Film, FPS, type Scene, SIZE } from "./film.ts";
import { playedWhole } from "./playback.ts";

if (mode !== "demo") throw new Error("Usage: demo.ts demo BASE OUT");
const FILE = "workbench-demo.webm";
const CAPTIONS = "captions.vtt";
const PROJECT = "Demonstration with a stub";
const WORDS = "5 degrees at 30 m/s";
const REQUEST = "What happens to lift and drag at 5 degrees and 30 m/s?";
const ASSISTANT = "details.assistant";
const FIGURES = "[aria-label='Recorded figures']";
const CHARTS = "[aria-label='Interactive charts of this run']";
const PANEL = "section.details";
const QUESTION = "What happens to lift and drag when the angle of attack increases from 0° to 5° at 30 m/s?";
const CL = "Lift coefficient Cl: ≈0 → 0.527";
const CD = "Drag coefficient Cd: 0.00881 → 0.01164 (+32.14%)";
const section = (name: string) => `section[aria-label="${name}"]`;
const form = (name: string) => `form[aria-label="${name}"]`;

const app = await Browser.open({ writes: true });
const film = await Film.start(app, await Browser.open({ writes: false }), `${out}/${FILE}`);
type Known = { run: Run; caseId: string };
const runs = new Map<string, Known>();
const archived = (name: string): Known => {
  const found = runs.get(name);
  if (!found) throw new Error(`The archived run ${name} is not here`);
  return found;
};
const writes = () => app.asked.filter((r) => r.method !== "GET" && r.pair === null);

// --- Off camera ---

const settled = () => app.until("the records", () =>
  !document.body.innerText.includes("The records are being read") && document.querySelector("main .loading") === null);
const says = (scope: string, text: string, time = 30_000) => app.untilFor(time, `“${text}” in ${scope}`, (of, wanted) =>
  document.querySelector<HTMLElement>(of)?.innerText.includes(wanted) === true, scope, text);

async function inspect(name: string): Promise<void> {
  const { run, caseId } = archived(name);
  await app.open(`/?${new URLSearchParams({ case: caseId, run: run.id })}`);
  await app.until("the run and its field", () => {
    const image = document.querySelector<HTMLImageElement>("main figure img");
    return image !== null && image.complete && image.naturalWidth > 0 && document.querySelectorAll("main .state .badge").length === 3 &&
      document.querySelector("main .loading") === null;
  });
}

async function compare(reference: string, other: string): Promise<void> {
  await app.open("/?view=compare");
  for (const [role, name] of [["Reference run", reference], ["Other run", other]] as const) {
    await app.choose(role, "Case", archived(name).caseId);
    await app.choose(role, "Run", archived(name).run.id);
  }
  await app.until("the answer", () => document.querySelector("[aria-labelledby=outcome] :is(.outcome, .withheld, .reasons)") !== null);
  await settled();
}

/** The host runs one of two fixed commands for this ID. It never gives an answer to a prompt. */
async function terminal(command: "prepare" | "launch", id: string): Promise<{ exit: string; log: string }> {
  const note = `${out}/${command}`;
  writeFileSync(`${note}.${command}`, `${id}\n`);
  for (const start = Date.now(); !existsSync(`${note}.exit`); await sleep(200))
    if (Date.now() - start > 180_000) throw new Error(`No answer to ${command}`);
  return { exit: readFileSync(`${note}.exit`, "utf8").trim(), log: readFileSync(`${note}.log`, "utf8").trim() };
}

/** Keeps the reading at the suction peak that the assessment recorded. */
async function readSuctionPeak(): Promise<void> {
  const { run } = archived("v0.1.0/aoa5");
  const { warnings } = await get<Assessment>(`/runs/${run.id}/assessment`);
  const peak = (warnings as { code: string; values: Record<string, number> }[]).find((w) => w.code === "suction_peak_low_yplus");
  const wall = (await listed<Artifact>(`/runs/${run.id}/artifacts`)).find((a) => a.artifact_type === "wall_data");
  if (!peak || !wall) throw new Error("The warning or the wall data is missing");
  const [head = "", ...lines] = (await contentOf(wall)).toString("utf8").trimEnd().split(/\r?\n/);
  const column = head.split(",").indexOf("xc");
  const places = [...new Set(lines.map((line) => Number(line.split(",")[column])))].sort((a, b) => a - b);
  await app.run(() => { document.querySelector<HTMLElement>("main figure .canvas")?.focus({ preventScroll: true }); });
  await app.press("Home");
  for (let i = 0; i < places.indexOf(peak.values.x_over_c ?? NaN); i += 1) await app.press("ArrowRight");
}

/** The archived picture of the speed, as the API returns it. */
async function fieldOf(name: string): Promise<Buffer> {
  const figure = (await listed<Artifact>(`/runs/${archived(name).run.id}/artifacts`)).find((a) => /(^|\/)speed-aoa\d\.png$/.test(a.name));
  if (!figure) throw new Error(`No picture of the speed of ${name}`);
  return contentOf(figure);
}

let execution = "";
let refusal = { exit: "", log: "" };
/** What the assistant asked for, what it put in the form, and what was saved by then. */
let offline: string[] | null = null;
let transferred: string[] = [];
let saved = -1;
const FIELD_DRAWN = () => {
  const image = document.querySelector<HTMLImageElement>("main figure img");
  return image !== null && image.complete && image.naturalWidth > 0;
};
const selected = (name: string) => app.run((key) => new URLSearchParams(location.search).get(key) ?? "", name);

// --- The storyboard ---

const SCENES: Scene[] = [
  {
    seconds: 7, label: "real", title: "The question",
    caption: "Computed flow speed around a NACA 0012 aerofoil at 5°: an archived numerical result, not a measurement.",
    play: async () => film.card(QUESTION, [], "hero", await fieldOf("v0.1.0/aoa5")),
  },
  {
    seconds: 9, label: "real", title: "The computed answer",
    caption: "These are archived numerical results. Next: how the workflow controls an attempt, then the evidence behind these values.",
    play: async () => film.card(QUESTION, [CL, CD], "hero", await fieldOf("v0.1.0/aoa5")),
  },
  {
    seconds: 8, label: "real", title: "Configuration",
    caption: "The archived 5° case: 30 m/s, 1 m chord, Reynolds number 2,000,000, with lift and drag axes aligned to the freestream.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await film.show(1.5);
      await film.point("", "aside .panel dl > :nth-child(3)");
      await film.show(2);
      await film.point("", "aside .panel dl > :nth-child(9)");
    },
  },
  {
    seconds: 10, label: "real", title: "Assumptions",
    caption: "Assumptions are stated: steady, two-dimensional, fully turbulent flow, with the k-omega SST model and wall functions. Transition is not modelled.",
    play: async () => {
      await film.point("", "aside .panel dl > :nth-child(12)");
      await film.show(1);
      await film.click("Boundary conditions and assumptions", "aside .panel", () => document.querySelector("aside .panel details[open] ul") !== null);
      await film.scroll("aside .panel details[open]");
      await film.point("", "aside .panel details[open] ul");
    },
  },
  {
    seconds: 9, label: "stub", title: "Part 1",
    caption: "Now a synthetic demonstration of the workflow. A stub replaces the solver, so nothing in this part is a flow result.",
    play: () => film.card("Part 1: from words to a queued attempt", [
      "The project, the decisions and the attempt are made up for this recording. A script makes the clicks that are a person's in real use.",
      "The mesh is real. No flow is solved.",
    ]),
  },
  {
    seconds: 11, label: "assist", title: "Suggestion from words",
    caption: "The optional offline assistant reads written values with a fixed grammar. No AI model is asked, and nothing leaves the page.",
    play: async () => {
      const made = async <T>(path: string, body: object) => (await post(path, body, true)).body as T;
      const [template] = await listed<Template>("/templates");
      const { id: project } = await made<Project>("/projects", { name: PROJECT });
      const { id } = await made<Case>("/cases", { project_id: project, template_id: template?.id, name: "NACA 0012" });
      await app.open(`/?${new URLSearchParams({ view: "review", project, workflow_case: id })}`);
      await settled();
      await app.until("the form", (of) => document.querySelector(`${of} select`) !== null, form("New proposal"));
      await app.run((of) => { document.querySelector(of)?.scrollIntoView(); }, section("New proposal"));
      await film.show(1);
      await film.click("Request assistant · Offline · advisory", ASSISTANT, () => document.querySelector("details.assistant textarea") !== null);
      await film.type("Request for the assistant", WORDS, ASSISTANT);
      const before = app.asked.length;
      await film.click("Read the request", ASSISTANT, () => document.querySelector("details.assistant [role=status]")?.textContent.includes("Unvalidated suggestion") === true);
      offline = app.asked.slice(before).filter(({ path }) => path !== "/health/ready").map(({ url }) => url);
      await film.scroll(`${ASSISTANT} [role=status]`, "center");
    },
  },
  {
    seconds: 10, label: "assist", title: "Review and transfer",
    caption: "The suggestion is unvalidated. A person compares it with the request and puts it in the form. That saves and checks nothing.",
    play: async () => {
      await film.point("", `${ASSISTANT} tbody tr:nth-child(1) td:nth-child(4)`);
      await film.show(2);
      await film.click("Use in proposal", ASSISTANT, () => document.querySelector("details.assistant [role=status]")?.textContent.includes("Put in the form") === true);
      await film.show(1);
      await film.scroll(form("New proposal"), "center");
      transferred = await app.run((of) => [...document.querySelectorAll<HTMLSelectElement>(`${of} select`)].slice(0, 2).map((e) => e.selectedOptions[0]?.text ?? ""), form("New proposal"));
      saved = writes().length;
    },
  },
  {
    seconds: 14, label: "record", title: "Live model, verified separately",
    caption: "A separate, optional route, not used in this recording: a live OpenAI model proposes the values. The checks and approvals stay the same.",
    play: () => film.card("From natural language to checked parameters", [
      "Natural language: “Set the angle of attack to 5 degrees.”",
      "OpenAI model proposes a structured parameter: angle of attack, 5°",
      "Deterministic validation checks the proposed value",
      "A person reviews and decides",
      "The model cannot authorise or execute simulations.",
      "One genuine OpenAI request was verified on 30 December 2026.",
    ], "flow"),
  },
  {
    seconds: 9, label: "stub", title: "Draft",
    caption: "Saving the draft is a separate, explicit step. The original request is kept word for word, for the record.",
    play: async () => {
      await film.type("Original request", REQUEST, form("New proposal"));
      await film.click("Save as draft", form("New proposal"), () => document.querySelector("section[aria-label='Selected proposal'] .heading code") !== null);
      await settled();
      await film.scroll(section("Selected proposal"));
    },
  },
  {
    seconds: 9, label: "stub", title: "Review of the configuration",
    caption: "The API checks the draft. The review has all values, reference values, assumptions, warnings and complete hashes.",
    play: async () => {
      await settled();
      await app.click("Check this draft", form("Check this draft"));
      await says(section("Check and decision"), "found it valid");
      await settled();
      await app.run((of) => { document.querySelector(of)?.scrollIntoView(); }, section("Configuration review"));
      await film.show(3);
      await film.scroll(`${section("Configuration review")} h4:nth-of-type(2)`);
      await film.show(1.5);
    },
  },
  {
    seconds: 9, label: "stub", title: "Decision 1: configuration",
    caption: "First decision, for a person: confirm the complete hash, then approve the configuration. This does not permit a solver run.",
    play: async () => {
      const decision = form("Decision about the configuration");
      await app.run((of) => { document.querySelector(of)?.scrollIntoView({ block: "end" }); }, decision);
      await film.show(.5);
      await film.pick("Decision", "Approve", decision);
      await film.click("I reviewed this configuration", decision);
      await film.show(1);
      await film.click("Approve this configuration", decision, () =>
        document.querySelector<HTMLElement>("section[aria-label='Check and decision']")?.innerText.includes("This does not permit a solver run.") === true);
      await film.scroll(section("Check and decision"));
    },
  },
  {
    seconds: 9, label: "stub", title: "Plan of one attempt",
    caption: "Meshing and planning ran at a terminal. The plan fixes mesh, inputs and image by hash, and says that the result will be synthetic.",
    play: async () => {
      await settled();
      await app.click("Request an attempt", form("Request an attempt"));
      await app.until("the attempt", () => document.querySelector("section[aria-label='Selected attempt'] .heading code") !== null);
      execution = await selected("execution");
      const { exit, log } = await terminal("prepare", execution);
      is("the attempt is meshed and planned without a solver", [exit, log.includes("No solver is involved.")], ["0", true]);
      await says(section("Plan"), "Plan SHA-256", 60_000);
      await settled();
      await app.run((of) => { document.querySelector(of)?.scrollIntoView(); }, section("Plan"));
      await film.show(1);
      await film.point("", `${section("Plan")} .synthetic-notice`);
      await film.show(1.5);
    },
  },
  {
    seconds: 8, label: "stub", title: "Decision 2: plan",
    caption: "Second decision, for a person: authorise exactly this plan, for one attempt. This starts nothing.",
    play: async () => {
      const decision = form("Decision about the plan");
      await app.run((of) => { document.querySelector(of)?.scrollIntoView({ block: "end" }); }, decision);
      await film.show(.4);
      await film.pick("Decision", "Authorise", decision);
      await film.click("I reviewed this plan", decision);
      await film.show(.8);
      await film.click("Authorise this plan", decision, () =>
        document.querySelector<HTMLElement>("section[aria-label='Selected attempt'] .heading")?.innerText.includes("Authorised") === true);
    },
  },
  {
    seconds: 9, label: "stub", title: "The terminal boundary",
    caption: "The attempt is queued. The page shows the command for the terminal. It cannot run it, and cannot give the approval typed there.",
    play: async () => {
      await settled();
      await film.scroll(form("Queue this attempt"), "center");
      await film.click("Queue this attempt", form("Queue this attempt"), () =>
        document.querySelector<HTMLElement>("section[aria-label='Selected attempt'] .heading")?.innerText.includes("Queued") === true);
      await settled();
      await film.scroll(section("Selected attempt"));
      await film.point("", `${section("Selected attempt")} pre.command`);
    },
  },
  {
    seconds: 9, label: "stub", title: "Decision 3: typed by a person",
    caption: "The third approval is typed by a person at a terminal. Nobody is there in this recording, so the worker refuses and starts nothing.",
    play: async () => {
      refusal = await terminal("launch", execution);
      await film.card("Terminal, recorded output. No keyboard is connected.",
        [`$ scripts/worker.sh run ${execution}`, refusal.log, `exit ${refusal.exit}`], "terminal");
    },
  },
  {
    seconds: 9, label: "real", title: "Part 2",
    caption: "From here everything is a real, archived solver result. It has no connection with the attempt in part 1.",
    play: () => film.card("Part 2: archived results of the real solver", [
      "OpenFOAM v1912 solved both angles on 23 December 2026. The workbench imported these runs and only reads them.",
      "They are not the outcome of the attempt that was just queued. That one never ran.",
    ]),
  },
  {
    seconds: 9, label: "real", title: "Separate statements",
    caption: "Origin, execution, numerical convergence and physical validation are separate statements. No run is physically validated.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await film.point("", "main .heading .origin");
      await film.show(.8);
      for (const name of ["Execution", "Numerical convergence", "Physical validation"]) {
        await film.point("", `main .state[aria-label="${name}"] .badge`);
        await film.show(.8);
      }
    },
  },
  {
    seconds: 9, label: "real", title: "Provenance",
    caption: "Every file of the run is recorded with its hash and its origin. The API checks a file against its hash before each download.",
    play: async () => {
      await film.click("Evidence", PANEL, () => document.querySelector("section.details table") !== null);
      await film.show(2.5);
      await film.click("Provenance", PANEL);
    },
  },
  {
    seconds: 8, label: "real", title: "Residuals at 5°",
    caption: "Residual history of the 5° run. The convergence criteria apply to the final window of 100 iterations.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await app.click("Hide panel", PANEL);
      await film.click("Residuals", CHARTS, () => document.querySelector("main figure .plot canvas") !== null);
      await film.scroll(CHARTS);
    },
  },
  {
    seconds: 9, label: "real", title: "Force histories at 5°",
    caption: "Lift and drag histories of the same run, then drag over the final window. The scale there is much finer.",
    play: async () => {
      await film.click("Cl history", CHARTS, () => document.querySelector("main figure .plot canvas") !== null);
      await film.show(1.8);
      await film.click("Cd history", CHARTS, () => document.querySelector("main figure .plot canvas") !== null);
      await film.show(1);
      await film.click("Final window", "main figure");
    },
  },
  {
    seconds: 9, label: "real", title: "Criteria",
    caption: "Each limit stands beside the recorded value. Meeting them shows that the iterations settled, not that the result is accurate.",
    play: async () => {
      await film.click("Show panel", PANEL);
      await film.show(1);
      await film.point("", `${PANEL} tbody tr:nth-child(3)`);
    },
  },
  {
    seconds: 8, label: "real", title: "Pressure at 5°",
    caption: "Computed kinematic pressure at 5°. In this field the lowest values appear near the leading edge, on the upper surface.",
    play: async () => {
      await app.click("Hide panel", PANEL);
      await film.click("Pressure", FIGURES, FIELD_DRAWN);
      await film.scroll("main figure");
    },
  },
  {
    seconds: 9, label: "real", title: "Velocity at 5°",
    caption: "Speed, then vectors. In this computed 5° field, the highest speeds and the lowest pressures both appear near the upper leading edge.",
    play: async () => {
      await film.click("Speed", FIGURES, FIELD_DRAWN);
      await film.scroll("main figure");
      await film.show(2.5);
      await film.click("Velocity vectors", FIGURES, FIELD_DRAWN);
      await film.scroll("main figure");
    },
  },
  {
    seconds: 11, label: "real", title: "Compare 0° and 5°",
    caption: "The computed lift coefficient rises from approximately zero to 0.527, and drag by 32.14%. The API decided that both runs can be compared.",
    play: async () => {
      await compare("v0.1.0/aoa0", "v0.1.0/aoa5");
      await film.show(2);
      await film.point("", "[aria-label='Table of differences'] tbody tr:nth-child(1) td:nth-child(4)");
      await film.show(1.5);
      await film.point("", "[aria-label='Table of differences'] tbody tr:nth-child(2) td:nth-child(4)");
    },
  },
  {
    seconds: 9, label: "real", title: "Both runs side by side",
    caption: "Histories share their axes. The fields stand side by side, each with its own colour scale. At 0° the computed pressure is symmetric.",
    play: async () => {
      await film.scroll("#pair-charts");
      await film.show(2.5);
      await film.scroll("#pair-fields");
    },
  },
  {
    seconds: 9, label: "real", title: "Withheld",
    caption: "The archived failed run against 5°: withheld. Every reason is listed, and no coefficient, difference or chart is shown.",
    play: async () => {
      await compare("v0.1.0/aoa0-failed", "v0.1.0/aoa5");
      await film.show(2.5);
      await film.scroll("#outcome");
    },
  },
  {
    seconds: 11, label: "real", title: "Near-wall limitation at 5°",
    caption: "Limitation at 5°: at the suction peak y+ is about 3.4, below the guide of 30 for the wall functions. The effect on lift and drag is unknown.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await app.click("Hide panel", PANEL);
      await film.click("Wall y+", CHARTS, () => document.querySelector("main figure .plotnote") !== null);
      await film.show(1.2);
      await readSuctionPeak();
      await film.show(1.2);
      await film.scroll("main figure .plotnote", "center");
      await film.point("", "main figure .plotnote");
    },
  },
  {
    seconds: 8, label: "real", title: "Outstanding validation",
    caption: "Still open: mesh independence, a comparison with experiment, and the effect of assuming fully turbulent flow.",
    play: async () => {
      await film.scroll("aside #warnings");
      await film.show(1);
      await film.point("", "aside #warnings li:nth-child(2)");
    },
  },
  {
    seconds: 13, label: "real", title: "The answer",
    caption: "Numerical convergence, mesh independence and physical validation are separate questions. Only the first is answered here.",
    play: () => film.card("Computed aerodynamic response", [
      "Cl: ≈0 → 0.527",
      "Cd: 0.00881 → 0.01164 (+32.14%)",
      "Both simulations converged.",
      "Physical accuracy remains unverified.",
      "Next engineering step: mesh sensitivity and experimental validation.",
    ], "closing"),
  },
];

// --- The file ---

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The scenes with their start. They are whole seconds long. */
const timed = SCENES.map((scene, i) => ({ ...scene, at: SCENES.slice(0, i).reduce((sum, { seconds }) => sum + seconds, 0) }));
const TOTAL = SCENES.reduce((sum, { seconds }) => sum + seconds, 0);
const SHOWN = { real: "Real, archived", stub: "Isolated stub", assist: "Offline assistance", record: "Separate record" };

/** The rows of one table of docs/workbench-demo.md. */
function guide(head: string): string[] {
  const lines = readFileSync("/guide.md", "utf8").split("\n");
  const start = lines.indexOf(head) + 2;
  const length = lines.slice(start).findIndex((line) => !line.startsWith("|"));
  return start < 2 ? [] : lines.slice(start, length < 0 ? undefined : start + length);
}

function texts(): void {
  if (TOTAL < 225 || TOTAL > 300) throw new Error(`The demonstration would take ${TOTAL} seconds, not 225 to 300`);
  // For somebody who reads 15 characters a second. The camera refuses more than two lines.
  const hasty = SCENES.filter(({ caption, seconds }) => caption.length > 15 * seconds || caption.length > 170);
  if (hasty.length > 0) throw new Error(`Captions too long to read: ${hasty.map((s) => s.title).join(", ")}`);
  const rows = timed.map(({ at, seconds, title, label, caption }) =>
    `| ${clock(at)}–${clock(at + seconds)} | ${title} | ${SHOWN[label]} | ${caption} |`);
  writeFileSync(`${out}/storyboard.md`, `${rows.join("\n")}\n`);
  // Before anything is filmed: a guide that differs from the film would be worse than none.
  if (!equal(guide("| Time | Scene | Label | Caption |"), rows)) throw new Error("The storyboard in docs/workbench-demo.md is not the one in storyboard.md");
  check(`docs/workbench-demo.md has the times and captions of the ${rows.length} scenes, in order and no other`, true);
  const stamp = (seconds: number) => `00:0${clock(seconds)}.000`;
  writeFileSync(`${out}/${CAPTIONS}`, `WEBVTT\n\n${timed.map(({ at, seconds, caption }) =>
    `${stamp(at)} --> ${stamp(at + seconds)}\n${caption}\n`).join("\n")}`);
}

/** The numbers and states that captions and title pages repeat are those of the API. */
async function facts(): Promise<void> {
  const [zero, five, failed] = ["v0.1.0/aoa0", "v0.1.0/aoa5", "v0.1.0/aoa0-failed"].map(archived) as [Known, Known, Known];
  const compared = async (reference: Known, other: Known) =>
    (await post("/comparisons", { reference_run_id: reference.run.id, other_run_id: other.run.id }, true)).body as Comparison;
  const { status, differences } = await compared(zero, five);
  const { cl, cd } = differences ?? {};
  is("Cl, Cd and the relative difference are as the film says",
    [status, Math.abs(cl?.reference ?? 1) < 1e-5, cl?.other.toFixed(3), cd?.reference.toFixed(5), cd?.other.toFixed(5), ((cd?.relative_difference ?? 0) * 100).toFixed(2)],
    ["compared", true, "0.527", "0.00881", "0.01164", "32.14"]);
  const refused = await compared(failed, five);
  is("the failed run is withheld, with reasons and without differences",
    [refused.status, refused.reasons.length > 0, refused.differences ?? null], ["withheld", true, null]);
  const revision = (await listed<Revision>(`/cases/${five.caseId}/revisions`)).find((r) => r.id === five.run.revision_id);
  is("the 5° case is as the film says", [revision?.angle_of_attack_deg, revision?.freestream_velocity_m_s, revision?.chord_m, revision?.reynolds_number], [5, 30, 1, 2e6]);
  const assessments = await Promise.all([zero, five].map(({ run }) => get<Assessment>(`/runs/${run.id}/assessment`)));
  is("both runs converged, and neither is validated",
    assessments.map((a) => [a.numerical_convergence, a.physical_validation_status, (a.criteria as { window?: number }).window]),
    [["converged", "not_validated", 100], ["converged", "not_validated", 100]]);
  const warnings = assessments[1]?.warnings as { code: string; values?: { yplus?: number } }[];
  is("y+ at the suction peak is as the film says", warnings.find((w) => w.code === "suction_peak_low_yplus")?.values?.yplus?.toFixed(1), "3.4");
  is("both were solved on the day that the film says", [zero, five].map(({ run }) => run.completed_at?.slice(0, 10)), ["2026-12-23", "2026-12-23"]);
  // What the captions say about the fields at 5°, in the published values at the wall and 7 mm from it.
  const rows = (name: string) => {
    const [head = "", ...lines] = readFileSync(`${BASELINE}/data/${name}`, "utf8").trimEnd().split(/\r?\n/);
    return lines.map((line) => Object.fromEntries(line.split(",").map((value, i) => [head.split(",")[i] ?? "", value])));
  };
  const lowest = rows("wall-5.csv").reduce((a, b) => Number(b.Cp) < Number(a.Cp) ? b : a);
  const fastest = rows("velocity-samples-5.csv").reduce((a, b) => Number(b.speed_m_s) > Number(a.speed_m_s) ? b : a);
  observe("near the leading edge at 5°", { lowest, fastest });
  is("at 5° the lowest pressure and the fastest sample lie on the upper side, in the first 5% of the chord",
    [lowest.side, Number(lowest.xc) < .05, Number(fastest.y_m) > 0, Number(fastest.x_m) < .05], ["upper", true, true, true]);
  // The live request is not repeated. Its record in this repository has what the film says.
  const record = readFileSync("/live-record.md", "utf8").replace(/\s+/g, " ");
  is("the record of the live OpenAI request has the date, the sentence and the answer of the film",
    ["## M16.6 result on 30 December 2026", "Step 1 passed.", "“Set the angle of attack to 5 degrees.” once", "accepted the reconstructed 5° suggestion"].filter((text) => !record.includes(text)), []);
  // What the pages show of the archive is, byte for byte, what this repository published.
  const published = JSON.parse(readFileSync(`${BASELINE}/provenance/provenance.json`, "utf8")) as { files: Record<string, { sha256: string }> };
  let matched = 0;
  for (const { run } of [zero, five])
    for (const file of (await listed<Artifact>(`/runs/${run.id}/artifacts`)).filter((a) => ["figure", "wall_data", "residual_force_history"].includes(a.artifact_type) && a.availability === "available")) {
      const digest = createHash("sha256").update(await contentOf(file)).digest("hex");
      const expected = published.files[file.name.replace(/^baseline\//, "")]?.sha256;
      if (digest !== file.sha256 || digest !== expected) check(`${file.name} is the published file`, false, { digest, recorded: file.sha256, expected });
      else matched += 1;
    }
  check(`${matched} figures and data files of the two runs have their published hashes`, matched > 0);
}

/** At normal speed from beginning to end, in a page without network. Then one picture per scene. */
async function playback(): Promise<void> {
  writeFileSync("/tmp/player.html", `<body style="margin:0"><video muted preload="auto" src="file://${out}/${FILE}"></video>`);
  const player = await Browser.open({ writes: false });
  await player.send("Page.navigate", { url: "file:///tmp/player.html" });
  await player.until("the video", () => (document.querySelector("video")?.readyState ?? 0) >= 4);
  const before = Date.now();
  await player.run(() => document.querySelector("video")?.play());
  await player.untilFor(TOTAL * 2000, "the end of the video", () => document.querySelector("video")?.ended === true || document.querySelector("video")?.error != null);
  const played = await player.run(() => {
    const video = document.querySelector("video") as HTMLVideoElement & { webkitAudioDecodedByteCount: number };
    const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
    return {
      ended: video.ended, error: video.error?.message ?? null, duration: video.duration, at: video.currentTime,
      width: video.videoWidth, height: video.videoHeight, audio: video.webkitAudioDecodedByteCount,
      totalVideoFrames, droppedVideoFrames,
    };
  });
  const seconds = (Date.now() - before) / 1000;
  observe("playback", { ...played, seconds });
  is("Chromium plays the file to its end, silent and in its full size",
    [played.ended, played.error, played.width, played.height, played.audio], [true, null, SIZE.width, SIZE.height, 0]);
  check(`the file lasts ${played.duration} s, and playing it took ${seconds} s`,
    Math.abs(played.duration - TOTAL) < .1 && Math.abs(played.at - TOTAL) < .1 && Math.abs(seconds - TOTAL) < 5, played);
  check(`frames decoded: ${played.totalVideoFrames} of ${film.length}, dropped by the player: ${played.droppedVideoFrames}`,
    playedWhole(played, film.length), played);

  // The separate captions as a player reads them, against the same storyboard as those in the picture.
  const cues = await player.run(async (text) => {
    const track = document.createElement("track");
    track.kind = "captions";
    const read = new Promise((resolve, reject) => { track.onload = resolve; track.onerror = () => { reject(new Error("The captions cannot be read")); }; });
    track.src = URL.createObjectURL(new Blob([text], { type: "text/vtt" }));
    document.querySelector("video")?.append(track);
    track.track.mode = "hidden";
    await read;
    return [...track.track.cues ?? []].map((cue) => [cue.startTime, cue.endTime, (cue as VTTCue).text]);
  }, readFileSync(`${out}/${CAPTIONS}`, "utf8"));
  is(`Chromium reads ${cues.length} captions, one for each scene, in order and without a gap`, cues,
    timed.map(({ at, seconds: length, caption }) => [at, at + length, caption]));

  const columns = 4;
  const [width, height] = [480, 360];
  const rows = Math.ceil(timed.length / columns);
  await player.size(columns * width, rows * height);
  await player.run(async (times, across, w, h) => {
    const video = document.querySelector("video") as HTMLVideoElement;
    const sheet = document.createElement("canvas");
    Object.assign(sheet, { width: across * w, height: Math.ceil(times.length / across) * h });
    for (const [i, time] of times.entries()) {
      const arrived = new Promise((resolve) => { video.addEventListener("seeked", resolve, { once: true }); });
      video.currentTime = time;
      await arrived;
      sheet.getContext("2d")?.drawImage(video, i % across * w, Math.floor(i / across) * h, w, h);
    }
    document.body.replaceChildren(sheet);
  }, timed.map(({ at, seconds: length }) => at + length - .5), columns, width, height);
  await player.screenshot("contact-sheet", rows * height, columns * width);
}

await report("demo", async () => {
  texts();
  for (const { id } of await listed<Case>("/cases"))
    for (const run of await listed<Run>(`/runs?case_id=${id}`)) runs.set(run.archive_reference ?? run.id, { run, caseId: id });
  is("the results in view are the archived ones of the real solver", [...runs.values()].map(({ run }) => run.origin), ["archived", "archived", "archived"]);
  await facts();
  for (const scene of SCENES) {
    await film.scene(scene);
    console.log(`ok     filmed: ${scene.title}, ${scene.seconds} s`);
  }
  await film.finish();
  // Only the ID differs from one recording to the next.
  const cards = film.cards.map(({ scene, texts: all }) =>
    `| ${scene} | ${all.join(" / ").replaceAll(execution, "ID").replace(/\s+/g, " ")} |`);
  writeFileSync(`${out}/cards.md`, `${cards.join("\n")}\n`);
  is("docs/workbench-demo.md has the title pages and the terminal text", guide("| Scene | Text |"), cards);
  is("every frame of the storyboard was written", film.length, TOTAL * FPS);
  is("the page sent these changes, and nothing else", writes().map((r) => r.path.replace(/[0-9a-f-]{36}/, "ID")),
    ["/proposals", "/proposals/ID/validate", "/proposals/ID/approve", "/executions", "/executions/ID/authorise", "/executions/ID/queue"]);
  is("the offline assistant asked nobody, and a person's click put 5° and 30 m/s in the form without saving",
    [offline, transferred, saved], [[], ["5°", "30 m/s"], 0]);
  check("the worker refused without a person at a terminal", refusal.exit !== "0" && refusal.log.includes("Interactive approval required"), refusal);
  const { status, worker, run_id } = await get<Execution>(`/executions/${execution}`);
  is("the attempt still waits, unclaimed and without a run", [status, worker, run_id], ["QUEUED", null, null]);
  const unexpected = app.complaints.filter((c) => !/status of 404 .*\/executions\/[^/]+\/plan$/.test(c));
  is("no error in the console, but for the plan that is not ready yet", unexpected, []);
  app.close(); // The player is to have the computer for itself.
  await playback();
  const content = readFileSync(`${out}/${FILE}`);
  observe("video", { file: FILE, bytes: content.length, sha256: createHash("sha256").update(content).digest("hex"), seconds: TOTAL, frames: film.length, fps: FPS, ...SIZE });
});
