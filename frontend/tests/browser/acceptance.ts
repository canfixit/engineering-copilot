// SPDX-License-Identifier: Apache-2.0
// Drives the served workbench in a real Chromium and checks the comparison of two runs, from the
// choice of the runs to the charts and images. scripts/test-browser.sh starts it.
//
// recorded  Every API answer is a recorded one from tests/data, given by the browser itself.
// live      The answers come from the API behind the proxy. Nothing is stored there. Only a late
//           answer or an outage is staged, by holding or refusing the browser's own request.
//
// Plain Node.js and the browser's debugging protocol, so no package has to be installed.
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";

import type { Artifact, Case, Comparison, Run } from "../../src/api/client";

const [mode = "", base = "", out = ""] = process.argv.slice(2);
if (!["recorded", "live"].includes(mode) || !base || !out) throw new Error("Usage: acceptance.ts recorded|live BASE OUT");
const live = mode === "live";
const DATA = new URL("../data/", import.meta.url);
const BASELINE = "/baseline";
const TIMEOUT = 30_000;

// --- Results ---

let failures = 0;
const observations: Record<string, unknown> = {};
const observe = (name: string, value: unknown) => { observations[name] = value; };
function check(what: string, passed: boolean, found?: unknown): void {
  console.log(passed ? `ok     ${what}` : `FAILED ${what}: ${JSON.stringify(found)}`);
  if (!passed) failures += 1;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const is = (what: string, found: unknown, expected: unknown) => { check(what, equal(found, expected), { found, expected }); };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Recorded answers ---

type Answer = { status: number; body: unknown };
type Answers = Partial<Record<string, Answer>>;
const read = (name: string) => JSON.parse(readFileSync(new URL(name, DATA), "utf8")) as Answers;
const RECORDED = read("recorded.json");
const COMPARED = read("comparisons.json");

function recorded(method: string, path: string, asked: string | null): Answer | Buffer | undefined {
  if (method === "POST") return asked === null ? undefined : COMPARED[asked];
  if (path === "/health/ready") return { status: 200, body: { status: "ready", checks: { database: true } } };
  const id = /^\/artifacts\/([^/]+)\/content$/.exec(path)?.[1];
  if (id === undefined) return RECORDED[path];
  const files = Object.keys(RECORDED).filter((key) => key.includes("/artifacts"))
    .flatMap((key) => (RECORDED[key]?.body as { items: Artifact[] }).items);
  const file = files.find((a) => a.id === id && a.name.startsWith("baseline/"));
  return file && readFileSync(file.name.replace(/^baseline/, BASELINE));
}

// --- The browser ---

type Json = Record<string, unknown>;
type Asked = { id: string; method: string; url: string; path: string; pair: string | null };
/** What to do with a request, instead of letting it through. */
type Staged = "hold" | "offline" | Answer;

class Browser {
  readonly #socket: WebSocket;
  readonly #waiting = new Map<number, (message: Json) => void>();
  #next = 0;
  #session = "";
  /** Every request of the whole check. Only added to, so that the last checks see all of them. */
  readonly #asked: Asked[] = [];
  readonly held: Asked[] = [];
  readonly complaints: string[] = [];
  stage: (request: Asked) => Staged | undefined = () => undefined;

  get asked(): readonly Asked[] { return this.#asked; }

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", ({ data }) => { this.#receive(JSON.parse(String(data)) as Json); });
  }

  static async open(process: ChildProcess): Promise<Browser> {
    const address = await new Promise<string>((resolve, reject) => {
      let text = "";
      process.stderr?.on("data", (data: Buffer) => {
        text += data.toString();
        const found = /DevTools listening on (ws:\S+)/.exec(text)?.[1];
        if (found) resolve(found);
      });
      process.on("exit", () => { reject(new Error(`Chromium ended: ${text}`)); });
    });
    const socket = new WebSocket(address);
    await new Promise((resolve) => { socket.addEventListener("open", resolve); });
    const browser = new Browser(socket);
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    browser.#session = String(sessionId);
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await browser.send(`${domain}.enable`);
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${watch.toString()})(${look.toString()})` });
    return browser;
  }

  async send(method: string, params: Json = {}): Promise<Json> {
    this.#next += 1;
    const id = this.#next;
    const answer = new Promise<Json>((resolve) => { this.#waiting.set(id, resolve); });
    this.#socket.send(JSON.stringify({ id, method, params, ...(this.#session && { sessionId: this.#session }) }));
    const message = await answer;
    if (message.error) throw new Error(`${method}: ${JSON.stringify(message.error)}`);
    return message.result as Json;
  }

  #receive(message: Json): void {
    if (typeof message.id === "number") {
      this.#waiting.get(message.id)?.(message);
      this.#waiting.delete(message.id);
      return;
    }
    const params = message.params as Json;
    if (message.method === "Fetch.requestPaused") void this.#paused(params);
    if (message.method === "Runtime.exceptionThrown") this.complaints.push(JSON.stringify(params.exceptionDetails));
    if (message.method === "Log.entryAdded") {
      const { level, text, url } = params.entry as Record<string, string>;
      if (level === "error") this.complaints.push(`${text ?? ""} ${url ?? ""}`);
    }
  }

  async #paused(params: Json): Promise<void> {
    const { url, method, postData } = params.request as { url: string; method: string; postData?: string };
    const { pathname, search } = new URL(url);
    const question = method === "POST" && postData ? JSON.parse(postData) as Record<string, string> : null;
    const request: Asked = {
      id: String(params.requestId),
      method,
      url,
      path: pathname.replace(/^\/api\/v1/, "") + search,
      pair: question && `${question.reference_run_id ?? ""} ${question.other_run_id ?? ""}`,
    };
    this.#asked.push(request);
    const staged = this.stage(request);
    if (staged === "hold") this.held.push(request);
    else if (staged === "offline") await this.#answer("Fetch.failRequest", { requestId: request.id, errorReason: "ConnectionRefused" });
    else if (staged) await this.#fulfil(request, staged);
    else await this.release(request);
  }

  /** Let a request through. False if the page no longer waits for it. */
  async release(request: Asked): Promise<boolean> {
    const api = /^\/(api\/v1|health)\//.test(new URL(request.url).pathname);
    if (live || !api) return this.#answer("Fetch.continueRequest", { requestId: request.id });
    return this.#fulfil(request, recorded(request.method, request.path, request.pair) ?? { status: 404, body: null });
  }

  #fulfil({ id, path }: Asked, answer: Answer | Buffer): Promise<boolean> {
    const file = Buffer.isBuffer(answer);
    const name = file ? recordedName(path) : "";
    const type = !file ? "application/json" : name.endsWith(".csv") ? "text/csv; charset=utf-8"
      : name.endsWith(".svg") ? "image/svg+xml" : "image/png";
    return this.#answer("Fetch.fulfillRequest", {
      requestId: id,
      responseCode: file ? 200 : answer.status,
      responseHeaders: [{ name: "Content-Type", value: type }],
      body: (file ? answer : Buffer.from(JSON.stringify(answer.body))).toString("base64"),
    });
  }

  async #answer(method: string, params: Json): Promise<boolean> {
    try {
      await this.send(method, params);
      return true;
    } catch (error) {
      // The page has given this request up.
      if (String(error).includes("Invalid InterceptionId")) return false;
      throw error;
    }
  }

  /** Run a function in the page. It can use nothing from this file but its arguments. */
  async run<A extends unknown[], R>(what: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const expression = `(${what.toString()})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
    return (result as { value: Awaited<R> }).value;
  }

  async until<A extends unknown[]>(what: string, test: (...args: A) => boolean, ...args: A): Promise<void> {
    for (const start = Date.now(); Date.now() - start < TIMEOUT; await sleep(25))
      if (await this.run(test, ...args)) return;
    throw new Error(`Nothing after ${TIMEOUT / 1000} s: ${what}. The page: ${await this.run(() => document.body.innerText.slice(0, 1500))}`);
  }

  async size(width: number, height = 900): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }

  /** Click a button as a person does, with the pointer at its centre. */
  async click(name: string, within = "body"): Promise<void> {
    const place = await this.run((label, scope) => {
      const buttons = [...document.querySelectorAll<HTMLElement>(`${scope} button`)];
      const found = buttons.find((b) => (b.getAttribute("aria-label") ?? b.innerText).replace("⇄", "").trim() === label);
      found?.scrollIntoView({ block: "center" });
      const box = found?.getBoundingClientRect();
      return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    }, name, within);
    if (!place) throw new Error(`No button ${name} in ${within}`);
    for (const type of ["mousePressed", "mouseReleased"])
      await this.send("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 });
  }

  async press(key: "End" | "Escape" | "ArrowRight" | "Enter"): Promise<void> {
    const windowsVirtualKeyCode = { End: 35, Escape: 27, ArrowRight: 39, Enter: 13 }[key]; // A dialog closes only with it.
    const text = key === "Enter" ? { text: "\r" } : {}; // And a button is pressed only with this.
    for (const type of ["keyDown", "keyUp"])
      await this.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode, ...(type === "keyDown" && text) });
  }

  async choose(role: "Reference run" | "Other run", field: "Case" | "Run", value: string): Promise<void> {
    const ready = `the choice ${field} of the ${role}`;
    await this.until(ready, (legend, label, option) => {
      const group = [...document.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent === legend);
      const labelled = [...group?.querySelectorAll("label") ?? []].find((l) => l.firstChild?.textContent?.trim() === label);
      const select = labelled?.querySelector("select");
      if (!select || ![...select.options].some((o) => o.value === option)) return false;
      select.value = option;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, role, field, value);
  }

  /** The window from its top left corner. WebP, because the repository has a size limit. */
  async screenshot(name: string, height = 900, width = 1440): Promise<void> {
    await sleep(300); // Fonts and the last frame of the charts.
    const y = await this.run(() => scrollY); // Below 1100 px the page scrolls, not its panes.
    const clip = { x: 0, y, width, height, scale: 1 };
    const { data } = await this.send("Page.captureScreenshot", { format: "webp", quality: 75, clip });
    writeFileSync(`${out}/${name}.webp`, Buffer.from(String(data), "base64"));
  }
}

function recordedName(path: string): string {
  for (const key of Object.keys(RECORDED).filter((k) => k.includes("/artifacts")))
    for (const a of (RECORDED[key]?.body as { items: Artifact[] }).items)
      if (path.includes(a.id)) return a.name;
  return "";
}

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

async function get<T>(path: string): Promise<T> {
  if (!live) return RECORDED[path]?.body as T;
  const response = await fetch(`${base}/api/v1${path}`);
  if (!response.ok) throw new Error(`${path}: status ${response.status}`);
  return await response.json() as T;
}
const LIST = "?limit=100&offset=0";
type List<T> = { items: T[]; total: number };

/** A comparison asked for outside the browser: through the proxy, or from the API itself. */
function ask(pair: string, direct: boolean): Promise<Answer & { text: string }> {
  const [reference_run_id, other_run_id] = pair.split(" ");
  const target = direct ? new URL("http://api:8000") : new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: target.hostname, port: target.port, method: "POST", path: "/api/v1/comparisons",
      headers: { Host: direct ? "localhost" : target.host, "Content-Type": "application/json" },
    }, (response) => {
      let text = "";
      response.on("data", (data: Buffer) => { text += data.toString(); });
      response.on("end", () => { resolve({ status: response.statusCode ?? 0, text, body: JSON.parse(text) }); });
    });
    request.on("error", reject);
    request.end(JSON.stringify({ reference_run_id, other_run_id }));
  });
}

const runs = new Map<string, Run>();
const expected = new Map<string, Comparison>();
const nameOf = (id: string) => runs.get(id)?.archive_reference ?? `Run ${id.slice(0, 8)}`;
/** The API's current answer about a pair, against which the page is checked. */
async function answerTo(reference: string, other: string): Promise<Answer> {
  const pair = `${reference} ${other}`;
  let answer = COMPARED[pair];
  if (live) {
    const [proxied, direct] = [await ask(pair, false), await ask(pair, true)];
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

/** An exact value back from the way the page writes it. */
const number = (text = "") => Number(text.replace(" × 10^", "e").replaceAll("−", "-").replaceAll(",", ""));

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
async function open(browser: Browser, path: string): Promise<void> {
  await browser.send("Page.navigate", { url: base + path });
  await browser.until("the page", (wanted) => location.pathname + location.search === wanted && document.querySelector("main") !== null, path);
}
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

async function accessible(browser: Browser, what: string): Promise<void> {
  await browser.send("Runtime.evaluate", { expression: readFileSync("/axe/axe.min.js", "utf8") });
  const found = await browser.run(async () => {
    const { axe } = globalThis as unknown as { axe: { run: () => Promise<{ passes: unknown[]; violations: { id: string; nodes: { target: unknown }[] }[] }> } };
    const { passes, violations } = await axe.run();
    return { passes: passes.length, violations: violations.map((v) => [v.id, v.nodes.map((n) => n.target)]) };
  });
  check(`axe finds no violation, contrast included: ${what} (${found.passes} rules passed)`,
    found.passes > 0 && found.violations.length === 0, found.violations);
}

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

async function scenarioA(browser: Browser): Promise<Comparison> {
  await open(browser, "/?view=compare");
  for (const [role, run] of [["Reference run", ARCHIVED_0], ["Other run", ARCHIVED_5]] as const) {
    await browser.choose(role, "Case", caseOf.get(run) ?? "");
    await browser.choose(role, "Run", run);
  }
  const answer = await compared(browser, "A", ARCHIVED_0, ARCHIVED_5);
  const { cl, cd } = answer.differences ?? {};
  check("A: ΔCl ≈ +0.527214, ΔCd ≈ +0.00283009, relative Cd ≈ +32.14%, no Cl ratio",
    cl?.absolute_difference.toFixed(6) === "0.527214" && cd?.absolute_difference.toFixed(8) === "0.00283009" &&
    ((cd.relative_difference ?? 0) * 100).toFixed(2) === "32.14" && cl.relative_difference === null, answer.differences);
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
async function inspected(browser: Browser): Promise<void> {
  await open(browser, `/?${new URLSearchParams({ case: caseOf.get(ARCHIVED_0) ?? "", run: ARCHIVED_0 })}`);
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
  await open(browser, address(EXECUTED_0, EXECUTED_5));
  const answer = await compared(browser, "B", EXECUTED_0, EXECUTED_5);
  is("B: the differences are those of the archived runs", answer.differences, archived.differences);
  const records = [];
  for (const id of [EXECUTED_0, EXECUTED_5] as const) {
    const run = runs.get(id);
    const { items } = await get<List<Artifact>>(`/runs/${id}/artifacts${LIST}`);
    is(`B: ${id} was executed by the packaged solver, and is not a fixture`,
      [run?.origin, run?.status, run?.exit_code, run?.execution_id, run?.provenance.statement],
      ["executed", "COMPLETED", 0, EXECUTIONS[id], "The installed solver matches its OpenFOAM package."]);
    const files = [];
    for (const a of items.filter(({ name }) => /^assessment\/(history|wall)-\d\.csv$/.test(name))) {
      const content = Buffer.from(await (await fetch(`${base}/api/v1/artifacts/${a.id}/content`)).arrayBuffer());
      const sha256 = createHash("sha256").update(content).digest("hex");
      const archive = createHash("sha256").update(readFileSync(`${BASELINE}/data/${a.name.replace("assessment/", "")}`)).digest("hex");
      files.push({ name: a.name, sha256, recorded: a.sha256 === sha256, sameAsBaseline: archive === sha256 });
    }
    check(`B: the CSV files of ${id} have their recorded hashes`, files.length === 2 && files.every((f) => f.recorded), files);
    records.push({
      run: id, execution: run?.execution_id, origin: run?.origin, solver: run?.solver_version, image: run?.environment_image,
      manifest: run?.input_manifest_sha256, started: run?.started_at, completed: run?.completed_at,
      plan: run?.provenance.plan_sha256, statement: run?.provenance.statement, artifacts: items.length, files,
    });
  }
  observe("B provenance", records);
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
    await open(browser, address(reference, other));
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
  await open(browser, address(ARCHIVED_5, ARCHIVED_5));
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
    await open(browser, address(reference, other));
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
  await open(browser, address(ARCHIVED_0, ARCHIVED_5));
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
  await open(browser, address(ARCHIVED_0, ARCHIVED_5));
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
  if (runs.has(EXECUTED_0) && live) {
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
  const { items } = await get<List<Artifact>>(`/runs/${run}/artifacts${LIST}`);
  const id = items.find((a) => a.name.endsWith(name))?.id;
  if (!id) throw new Error(`No ${name}`);
  return (request) => request.path === `/artifacts/${id}/content`;
}

/** Everything the API lists, to show that nothing was added or changed. */
async function records(): Promise<string> {
  const parts = [];
  for (const path of ["projects", "cases", "proposals", "executions", "runs", "templates"]) {
    const response = await fetch(`${base}/api/v1/${path}${path === "templates" ? "" : LIST}`);
    parts.push(`${path} ${response.status} ${await response.text()}`);
  }
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

// --- All of it ---

const cases = await get<List<Case>>(`/cases${LIST}`);
for (const { id } of cases.items)
  for (const run of (await get<List<Run>>(`/runs?case_id=${id}&limit=100&offset=0`)).items) {
    runs.set(run.id, run);
    caseOf.set(run.id, id);
  }
const before = live ? await records() : "";

const [chromium = ""] = readdirSync("/ms-playwright").filter((name) => name.startsWith("chromium_headless_shell-"));
// The container has no capabilities, which Chromium's own sandbox would need. It loads one page,
// served by this repository, and has no route to the internet.
const process_ = spawn(`/ms-playwright/${chromium}/chrome-headless-shell-linux64/chrome-headless-shell`, [
  "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=/tmp/chromium", "--window-size=1440,900", "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
try {
  const browser = await Browser.open(process_);
  const { userAgent } = await browser.run(() => ({ userAgent: navigator.userAgent }));
  Object.assign(observations, { mode, base, browser: userAgent, at: new Date().toISOString() });
  await browser.size(1440);
  const archived = await scenarioA(browser);
  await inspected(browser);
  const quiet = [...browser.complaints];
  if (live) await scenarioB(browser, archived);
  else console.log("--     B: not possible with recorded answers. Use the live mode.");
  await scenarioC(browser);
  is("no error or policy violation in the console in A to C", [...quiet, ...browser.complaints], []);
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
  if (live) is("the API lists the same records as before", await records(), before);
} catch (error) {
  check("the scenarios ran to the end", false, String(error));
} finally {
  process_.kill();
  writeFileSync(`${out}/observations.json`, `${JSON.stringify(observations, null, 2)}\n`);
}
console.log(failures === 0 ? `PASS: ${mode}` : `FAILED: ${failures} checks, ${mode}`);
process.exit(failures === 0 ? 0 : 1);
