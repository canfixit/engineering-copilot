// SPDX-License-Identifier: Apache-2.0
// Records the silent demonstration of docs/workbench-demo.md, and plays the file to the end.
//
// The archived results of the real solver are read. Everything after them is done in a temporary
// installation with a stub, and ends where a person would have to type an approval at a terminal.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { Artifact, Assessment, Case, Execution, Project, Run, Template } from "../../src/api/client";
import { Browser, check, contentOf, get, is, listed, mode, observe, out, post, report, sleep } from "./browser.ts";
import { Film, FPS, type Scene, SIZE } from "./film.ts";
import { playedWhole } from "./playback.ts";

if (mode !== "demo") throw new Error("Usage: demo.ts demo BASE OUT");
const FILE = "workbench-demo.webm";
const PROJECT = "Demonstration with a stub";
const REQUEST = "Lift and drag at 5 degrees and 30 m/s, please.";
const CHARTS = "[aria-label='Interactive charts of this run']";
const PANEL = "section.details";
const section = (name: string) => `section[aria-label="${name}"]`;
const form = (name: string) => `form[aria-label="${name}"]`;

const app = await Browser.open({ writes: true });
const film = await Film.start(app, await Browser.open({ writes: false }), `${out}/${FILE}`);
const runs = new Map<string, { run: Run; caseId: string }>();
const archived = (name: string) => {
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

let execution = "";
let refusal = { exit: "", log: "" };
const selected = (name: string) => app.run((key) => new URLSearchParams(location.search).get(key) ?? "", name);

// --- The storyboard ---

const SCENES: Scene[] = [
  {
    seconds: 7, label: "none", title: "Start",
    caption: "Real Chromium screens of an isolated installation. A script moves the pointer and clicks. Waits are cut.",
    play: () => film.card("NACA 0012 at 30 m/s, 0° and 5°", [
      "Part 1: archived results of the real OpenFOAM solver.",
      "Part 2: proposing and deciding a new attempt, with a stub in place of the solver.",
    ]),
  },
  {
    seconds: 8, label: "real", title: "Inspect 5°",
    caption: "The archived 5° run: 30 m/s, 1 m chord, Reynolds number 2,000,000. Units and axes are stated.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await film.show(1.5);
      await film.point("", "aside .panel dl > :nth-child(2)");
      await film.show(2);
      await film.point("", "aside .panel dl > :nth-child(3)");
    },
  },
  {
    seconds: 8, label: "real", title: "Separate statements",
    caption: "Origin, execution, numerical convergence and physical validation are separate statements. No run is physically validated.",
    play: async () => {
      await film.point("", "main .heading .origin");
      await film.show(.8);
      for (const name of ["Execution", "Numerical convergence", "Physical validation"]) {
        await film.point("", `main .state[aria-label="${name}"] .badge`);
        await film.show(.8);
      }
    },
  },
  {
    seconds: 7, label: "real", title: "Pressure at 5°",
    caption: "Recorded kinematic pressure at 5°. The pressure is lowest over the nose, on the upper surface.",
    play: async () => {
      await film.click("Hide panel", PANEL);
      await film.scroll("main figure");
      await film.show(1);
    },
  },
  {
    seconds: 6, label: "real", title: "Pressure at 0°",
    caption: "At 0° the field is symmetric, and the recorded lift coefficient is zero within 1e-05.",
    play: async () => {
      await inspect("v0.1.0/aoa0");
      await app.click("Hide panel", PANEL);
      await film.show(2.5);
      await film.scroll("main figure");
    },
  },
  {
    seconds: 9, label: "real", title: "Convergence at 5°",
    caption: "Residuals and force histories of the 5° run. The criteria apply to the final window of 100 iterations.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await app.click("Hide panel", PANEL);
      await film.click("Residuals", CHARTS, () => document.querySelector("main figure .plot canvas") !== null);
      await film.scroll(CHARTS);
      await film.show(1.5);
      await film.click("Cd history", CHARTS, () => document.querySelector("main figure .plot canvas") !== null);
      await film.show(.6);
      await film.click("Final window", "main figure");
    },
  },
  {
    seconds: 8, label: "real", title: "Criteria",
    caption: "Each limit stands beside the recorded value. Meeting them shows that the iterations settled, not that the result is accurate.",
    play: async () => {
      await film.click("Show panel", PANEL);
      await film.show(1);
      await film.point("", `${PANEL} tbody tr:nth-child(3)`);
    },
  },
  {
    seconds: 11, label: "real", title: "Near-wall limitation at 5°",
    caption: "Limitation at 5°: at the suction peak y+ is about 3.4, below the guide of 30 for the wall functions. The effect on lift and drag is unknown.",
    play: async () => {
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
    seconds: 9, label: "real", title: "Compare 0° and 5°",
    caption: "The API decides that both runs can be compared, and calculates the differences. Zero lift at 0° gives no relative value.",
    play: async () => {
      await compare("v0.1.0/aoa0", "v0.1.0/aoa5");
      await film.show(2);
      await film.point("", "[aria-label='Table of differences'] tbody tr:nth-child(1) td:nth-child(4)");
      await film.show(1.5);
      await film.point("", "[aria-label='Table of differences'] tbody tr:nth-child(2) td:nth-child(4)");
    },
  },
  {
    seconds: 8, label: "real", title: "Both runs on the same axes",
    caption: "Histories and surface pressure share their axes. The recorded fields stand side by side, each with its own colour scale.",
    play: async () => {
      await film.scroll("figure[aria-label^='Surface']");
      await film.show(2.5);
      await film.scroll("#pair-fields");
      await film.show(1);
    },
  },
  {
    seconds: 8, label: "real", title: "Withheld",
    caption: "The archived failed run against 5°: withheld. Every reason is listed, and no coefficient, difference or chart is shown.",
    play: async () => {
      await compare("v0.1.0/aoa0-failed", "v0.1.0/aoa5");
      await film.show(2.5);
      await film.scroll("#outcome");
    },
  },
  {
    seconds: 7, label: "stub", title: "Part 2",
    caption: "From here a stub replaces the solver, and the database is temporary. Nothing that follows is a flow result.",
    play: () => film.card("Isolated stub", [
      "The project, the decisions and the attempt are made up for this recording. A script makes the clicks that are a person's in real use.",
      "The mesh is real. No flow is solved.",
    ]),
  },
  {
    seconds: 12, label: "stub", title: "Structured proposal",
    caption: "A proposal has only values and units that the template supports. The original request is kept word for word, and nothing interprets it.",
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
      await film.pick("Angle of attack", "5°", form("New proposal"));
      await film.pick("Freestream velocity", "30 m/s", form("New proposal"));
      await film.type("Original request", REQUEST, form("New proposal"));
      await film.click("Save as draft", form("New proposal"), () => document.querySelector("section[aria-label='Selected proposal'] .heading code") !== null);
    },
  },
  {
    seconds: 8, label: "stub", title: "Review of the configuration",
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
    seconds: 8, label: "stub", title: "The terminal boundary",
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
    seconds: 9, label: "real", title: "Evidence of the real 5° run",
    caption: "Back to the real 5° run: its files with their hashes, and where they came from. A file that changed is not shown.",
    play: async () => {
      await inspect("v0.1.0/aoa5");
      await film.show(.4);
      await film.click("Evidence", PANEL, () => document.querySelector("section.details table") !== null);
      await film.show(2.5);
      await film.click("Provenance", PANEL);
    },
  },
  {
    seconds: 6, label: "none", title: "End",
    caption: "Converged is not validated. In use, a person makes every decision.",
    play: () => film.card("What stays open", [
      "Accuracy against measurements. Independence of the mesh. The low y+ at the suction peak.",
      "Procedure and transcript: docs/workbench-demo.md",
    ]),
  },
];

// --- The file ---

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The scenes with their start. They are whole seconds long. */
const timed = SCENES.map((scene, i) => ({ ...scene, at: SCENES.slice(0, i).reduce((sum, { seconds }) => sum + seconds, 0) }));
const TOTAL = SCENES.reduce((sum, { seconds }) => sum + seconds, 0);
const SHOWN = { real: "Real, archived", stub: "Isolated stub", none: "None" };

function texts(): void {
  if (TOTAL < 120 || TOTAL > 180) throw new Error(`The demonstration would take ${TOTAL} seconds, not 120 to 180`);
  // For somebody who reads 17 characters a second, and in at most two lines.
  const hasty = SCENES.filter(({ caption, seconds }) => caption.length > 17 * seconds || caption.length > 170);
  if (hasty.length > 0) throw new Error(`Captions too long to read: ${hasty.map((s) => s.title).join(", ")}`);
  // Compared with docs/workbench-demo.md by scripts/test-browser.sh.
  writeFileSync(`${out}/storyboard.md`, timed.map(({ at, seconds, title, label, caption }) =>
    `| ${clock(at)}–${clock(at + seconds)} | ${title} | ${SHOWN[label]} | ${caption} |\n`).join(""));
  const stamp = (seconds: number) => `00:0${clock(seconds)}.000`;
  writeFileSync(`${out}/captions.vtt`, `WEBVTT\n\n${timed.map(({ at, seconds, caption }) =>
    `${stamp(at)} --> ${stamp(at + seconds)}\n${caption}\n`).join("\n")}`);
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
  for (const scene of SCENES) {
    await film.scene(scene);
    console.log(`ok     filmed: ${scene.title}, ${scene.seconds} s`);
  }
  await film.finish();
  is("every frame of the storyboard was written", film.length, TOTAL * FPS);
  is("the page sent these changes, and nothing else", writes().map((r) => r.path.replace(/[0-9a-f-]{36}/, "ID")),
    ["/proposals", "/proposals/ID/validate", "/proposals/ID/approve", "/executions", "/executions/ID/authorise", "/executions/ID/queue"]);
  check("the worker refused without a person at a terminal", refusal.exit !== "0" && refusal.log.includes("Interactive approval required"), refusal);
  const { status, worker, run_id } = await get<Execution>(`/executions/${execution}`);
  is("the attempt still waits, unclaimed and without a run", [status, worker, run_id], ["QUEUED", null, null]);
  const unexpected = app.complaints.filter((c) => !/status of 404 .*\/executions\/[^/]+\/plan$/.test(c));
  is("no error in the console, but for the plan that is not ready yet", unexpected, []);
  await playback();
  const content = readFileSync(`${out}/${FILE}`);
  observe("video", { file: FILE, bytes: content.length, sha256: createHash("sha256").update(content).digest("hex"), seconds: TOTAL, frames: film.length, fps: FPS, ...SIZE });
});
