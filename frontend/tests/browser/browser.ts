// SPDX-License-Identifier: Apache-2.0
// What every check in a real Chromium shares: where it runs, how it reports, the recorded answers,
// and the browser itself. scripts/test-browser.sh starts the checks.
//
// Plain Node.js and the browser's debugging protocol, so no package has to be installed.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";

import type { Artifact, Case, Project } from "../../src/api/client";

const MODES = ["recorded", "live", "isolated", "outcomes"] as const;
type Mode = (typeof MODES)[number];
const [asked = "", address = "", directory = ""] = process.argv.slice(2);
const valid = MODES.find((name) => name === asked);
if (!valid || !address || !directory) throw new Error(`Usage: node <check>.ts ${MODES.join("|")} BASE OUT`);
export const mode: Mode = valid;
export const base = address;
export const out = directory;
/** Whether an API stands behind the proxy. If not, the browser gets recorded answers. */
export const live = mode !== "recorded";
const DATA = new URL("../data/", import.meta.url);
export const BASELINE = "/baseline";
/** The files of the two executions that the real solver made, if this computer has them. Read-only. */
export const EXECUTED = existsSync("/executed") ? "/executed" : null;
const TIMEOUT = 30_000;

// --- Results ---

let failures = 0;
const observations: Record<string, unknown> = {};
export const observe = (name: string, value: unknown) => { observations[name] = value; };
export function check(what: string, passed: boolean, found?: unknown): void {
  console.log(passed ? `ok     ${what}` : `FAILED ${what}: ${JSON.stringify(found)}`);
  if (!passed) failures += 1;
}
export const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const is = (what: string, found: unknown, expected: unknown) => { check(what, equal(found, expected), { found, expected }); };
/** Something the workbench does that a review has to know. It is reported, and fails nothing. */
export function known(what: string, found: unknown): void {
  console.log(`--     known: ${what}`);
  observe(`known: ${what}`, found);
}
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the scenarios to the end, or to the first that cannot go on, and reports. */
export async function report(name: string, scenarios: () => Promise<void>): Promise<never> {
  Object.assign(observations, { mode, base, at: new Date().toISOString() });
  try {
    await scenarios();
  } catch (error) {
    check("the scenarios ran to the end", false, String(error));
  }
  for (const browser of open_) browser.close();
  writeFileSync(`${out}/${name}.json`, `${JSON.stringify(observations, null, 2)}\n`);
  console.log(failures === 0 ? `PASS: ${name}, ${mode}` : `FAILED: ${failures} checks, ${name}, ${mode}`);
  process.exit(failures === 0 ? 0 : 1);
}

// --- Recorded answers ---

export type Answer = { status: number; body: unknown };
type Answers = Partial<Record<string, Answer>>;
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, DATA), "utf8"));
const executed = read("executed.json") as { projects: Project[]; cases: Case[]; answers: Answers; comparisons: Answers };
const RECORDED = { ...read("recorded.json") as Answers, ...executed.answers };
export const COMPARED = { ...read("comparisons.json") as Answers, ...executed.comparisons };

type Listed<T> = { items: T[]; total: number };
export const LIST = "?limit=100&offset=0";
// The two real runs were recorded from another installation, so they come after its projects and cases.
for (const [path, more] of [[`/projects${LIST}`, executed.projects], [`/cases${LIST}`, executed.cases]] as const) {
  const list = RECORDED[path]?.body as Listed<unknown>;
  list.items.push(...more);
  list.total += more.length;
}
const FILES = Object.keys(RECORDED).filter((key) => key.includes("/artifacts"))
  .flatMap((key) => (RECORDED[key]?.body as Listed<Artifact>).items);

/** The bytes of a recorded file, where this repository or this computer has them. */
export function recordedFile(id: string): Buffer | undefined {
  const file = FILES.find((a) => a.id === id);
  if (file?.name.startsWith("baseline/")) return readFileSync(file.name.replace(/^baseline/, BASELINE));
  if (file?.storage_root !== "executions") return undefined;
  const path = `${EXECUTED ?? ""}/${file.relative_path ?? ""}`;
  if (EXECUTED !== null && existsSync(path)) return readFileSync(path);
  // Byte for byte the same file, if the hash that the API recorded for both is the same.
  const same = FILES.find((a) => a.name.startsWith("baseline/") && a.sha256 === file.sha256);
  return same && recordedFile(same.id);
}

function recorded(method: string, path: string, pair: string | null): Answer | Buffer | undefined {
  if (method === "POST") return pair === null ? undefined : COMPARED[pair];
  if (path === "/health/ready") return { status: 200, body: { status: "ready", checks: { database: true } } };
  const id = /^\/artifacts\/([^/]+)\/content$/.exec(path)?.[1];
  return id === undefined ? RECORDED[path] : recordedFile(id);
}

// --- Asking the API outside the browser ---

export async function get<T>(path: string): Promise<T> {
  if (!live) return RECORDED[path]?.body as T;
  const response = await fetch(`${base}/api/v1${path}`);
  if (!response.ok) throw new Error(`${path}: status ${response.status}`);
  return await response.json() as T;
}
export const listed = async <T>(path: string): Promise<T[]> =>
  (await get<Listed<T>>(`${path}${path.includes("?") ? "&" : "?"}${LIST.slice(1)}`)).items;

/** The content of a file, through the proxy. */
export async function contentOf({ id, name }: Artifact): Promise<Buffer> {
  const found = live ? Buffer.from(await (await fetch(`${base}/api/v1/artifacts/${id}/content`)).arrayBuffer()) : recordedFile(id);
  if (!found) throw new Error(`No recorded content of ${name}`);
  return found;
}

/** A POST outside the browser and without an Origin: through the proxy, or to the API itself. */
export function post(path: string, body: object, direct: boolean): Promise<Answer & { text: string }> {
  const target = direct ? new URL("http://api:8000") : new URL(base);
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      host: target.hostname, port: target.port, method: "POST", path: `/api/v1${path}`,
      headers: { Host: direct ? "localhost" : target.host, "Content-Type": "application/json" },
    }, (response) => {
      let text = "";
      response.on("data", (data: Buffer) => { text += data.toString(); });
      response.on("end", () => { resolve({ status: response.statusCode ?? 0, text, body: JSON.parse(text) }); });
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
}

// --- The browser ---

type Json = Record<string, unknown>;
export type Asked = {
  id: string;
  method: string;
  url: string;
  path: string;
  /** Of a comparison, the two run IDs. */
  pair: string | null;
  body: string | null;
  headers: Record<string, string>;
};
/** What to do with a request, instead of letting it through. "lose" loses only its answer. */
export type Staged = "hold" | "offline" | "lose" | Answer;
const KEYS = {
  Tab: 9, Enter: 13, Escape: 27, " ": 32, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, "+": 187, "0": 48,
};
export type Key = keyof typeof KEYS;

type Found = { x: number; y: number; type: string; checked: boolean; text: string };
/** How the page is found by what a person reads on it. Installed in every page. */
type Controls = {
  name: (element: Element) => string;
  find: (name: string, scope: string) => HTMLElement | undefined;
};
function install(): void {
  const clean = (text: string | null | undefined) => (text ?? "").replace("⇄", "").replace("(optional)", "").replace(/\s+/g, " ").trim();
  const name = (element: Element): string => {
    const label = element.getAttribute("aria-label");
    if (label !== null) return label;
    if (!element.matches("input, select, textarea")) return clean((element as HTMLElement).innerText);
    const [own] = (element as HTMLInputElement).labels ?? [];
    // A label around its choices would otherwise include every one of them.
    return clean(own?.contains(element) && element.matches("select") ? own.firstChild?.textContent : own?.innerText);
  };
  const find = (wanted: string, scope: string) => {
    const all = [...document.querySelectorAll<HTMLElement>(`:is(${scope}) :is(button, summary, input, select, textarea, [tabindex="0"])`)]
      .filter((element) => element.checkVisibility());
    return all.find((element) => name(element) === wanted) ??
      all.find((element) => element.matches("input[type=checkbox]") && name(element).startsWith(wanted));
  };
  Object.assign(globalThis, { controls: { name, find } });
}

const open_: Browser[] = [];
export class Browser {
  readonly #socket: WebSocket;
  readonly #process: ChildProcess;
  readonly #waiting = new Map<number, (message: Json) => void>();
  readonly #writes: boolean;
  readonly #losing = new Set<string>();
  #next = 0;
  #session = "";
  /** Every request of the whole check. Only added to, so that the last checks see all of them. */
  readonly #asked: Asked[] = [];
  readonly held: Asked[] = [];
  readonly complaints: string[] = [];
  stage: (request: Asked) => Staged | undefined = () => undefined;

  get asked(): readonly Asked[] { return this.#asked; }

  private constructor(socket: WebSocket, process: ChildProcess, writes: boolean) {
    this.#socket = socket;
    this.#process = process;
    this.#writes = writes;
    socket.addEventListener("message", ({ data }) => { this.#receive(JSON.parse(String(data)) as Json); });
  }

  /** Without `writes`, a request that could change a record is stopped here, in the browser. */
  static async open({ writes, script = "" }: { writes: boolean; script?: string }): Promise<Browser> {
    const [chromium = ""] = readdirSync("/ms-playwright").filter((name) => name.startsWith("chromium_headless_shell-"));
    // The container has no capabilities, which Chromium's own sandbox would need. It loads one page,
    // served by this repository, and has no route to the internet.
    const process = spawn(`/ms-playwright/${chromium}/chrome-headless-shell-linux64/chrome-headless-shell`, [
      "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=/tmp/chromium-${open_.length}`,
      "--window-size=1440,900", "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    const address = await new Promise<string>((resolve, reject) => {
      let text = "";
      process.stderr.on("data", (data: Buffer) => {
        text += data.toString();
        const found = /DevTools listening on (ws:\S+)/.exec(text)?.[1];
        if (found) resolve(found);
      });
      process.on("exit", () => { reject(new Error(`Chromium ended: ${text}`)); });
    });
    const socket = new WebSocket(address);
    await new Promise((resolve) => { socket.addEventListener("open", resolve); });
    const browser = new Browser(socket, process, writes);
    open_.push(browser);
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    browser.#session = String(sessionId);
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await browser.send(`${domain}.enable`);
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${install.toString()})();${script}` });
    await browser.size(1440);
    observe("browser", await browser.run(() => navigator.userAgent));
    return browser;
  }

  close(): void { this.#process.kill(); }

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
    if (message.method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(String(params.type)))
      this.complaints.push(`console.${String(params.type)} ${JSON.stringify(params.args)}`);
    if (message.method === "Log.entryAdded") {
      const { level, text, url } = params.entry as Record<string, string>;
      if (level === "error") this.complaints.push(`${text ?? ""} ${url ?? ""}`);
    }
  }

  async #paused(params: Json): Promise<void> {
    const id = String(params.requestId);
    if (this.#losing.delete(id)) {
      // The API has answered, and its answer never arrives.
      await this.#answer("Fetch.failRequest", { requestId: id, errorReason: "ConnectionReset" });
      return;
    }
    const { url, method, postData, headers } = params.request as
      { url: string; method: string; postData?: string; headers: Record<string, string> };
    const { pathname, search } = new URL(url);
    const path = pathname.replace(/^\/api\/v1/, "") + search;
    const question = method === "POST" && path === "/comparisons" && postData
      ? JSON.parse(postData) as Record<string, string> : null;
    const request: Asked = {
      id, method, url, path, body: postData ?? null, headers,
      pair: question && `${question.reference_run_id ?? ""} ${question.other_run_id ?? ""}`,
    };
    this.#asked.push(request);
    if (!this.#writes && method !== "GET" && request.pair === null) {
      check("nothing that could change a record is asked for", false, [method, url]);
      await this.#answer("Fetch.failRequest", { requestId: id, errorReason: "BlockedByClient" });
      return;
    }
    const staged = this.stage(request);
    if (staged === "hold") this.held.push(request);
    else if (staged === "offline") await this.#answer("Fetch.failRequest", { requestId: id, errorReason: "ConnectionRefused" });
    else if (staged === "lose") {
      this.#losing.add(id);
      await this.#answer("Fetch.continueRequest", { requestId: id, interceptResponse: true });
    } else if (staged) await this.#fulfil(request, staged);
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
    const type = file ? FILES.find((a) => path.includes(a.id))?.content_type ?? "" : "application/json";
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
    await this.untilFor(TIMEOUT, what, test, ...args);
  }

  async untilFor<A extends unknown[]>(time: number, what: string, test: (...args: A) => boolean, ...args: A): Promise<void> {
    for (const start = Date.now(); Date.now() - start < time; await sleep(25))
      if (await this.run(test, ...args)) return;
    throw new Error(`Nothing after ${time / 1000} s: ${what}. The page: ${await this.run(() => document.body.innerText.slice(0, 1500))}`);
  }

  async open(path: string): Promise<void> {
    await this.send("Page.navigate", { url: base + path });
    await this.until("the page", (wanted) => location.pathname + location.search === wanted && document.querySelector("main") !== null, path);
  }

  async size(width: number, height = 900): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }

  /** Bring a control into view, once it is there and can be used. */
  async #locate(name: string, scope: string): Promise<Found> {
    await this.until(`the control ${name} in ${scope}`, (wanted, within) => {
      const found = (globalThis as unknown as { controls: Controls }).controls.find(wanted, within);
      return found !== undefined && !found.matches(":disabled");
    }, name, scope);
    return this.run((wanted, within) => {
      const found = (globalThis as unknown as { controls: Controls }).controls.find(wanted, within) as HTMLInputElement;
      found.scrollIntoView({ block: "center" });
      const { x, y, width, height } = found.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, type: found.tagName, checked: found.checked, text: found.value };
    }, name, scope);
  }

  /** Click as a person does, with the pointer at the centre. */
  async click(name: string, scope = "body"): Promise<void> {
    const { x, y } = await this.#locate(name, scope);
    for (const type of ["mousePressed", "mouseReleased"])
      await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }

  async press(key: Key, shift = false): Promise<void> {
    const text = { Enter: "\r", " ": " ", "+": "+", "0": "0" }[key as string];
    const event = {
      key, code: { " ": "Space", "+": "Equal", "0": "Digit0" }[key as string] ?? key, windowsVirtualKeyCode: KEYS[key], modifiers: shift ? 8 : 0,
    };
    await this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...event, ...(text && { text }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }

  /** Reach a control with the Tab key alone, from wherever the focus is. */
  async tab(name: string, scope = "body"): Promise<Found> {
    const found = await this.#locate(name, scope);
    for (let i = 0; i < 400; i += 1) {
      if (await this.run((wanted, within) => {
        const element = (globalThis as unknown as { controls: Controls }).controls.find(wanted, within);
        return element !== undefined && element === document.activeElement;
      }, name, scope)) return found;
      await this.press("Tab");
    }
    throw new Error(`The Tab key does not reach ${name} in ${scope}`);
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

// --- Checks for any page ---

export async function accessible(browser: Browser, what: string): Promise<void> {
  await browser.send("Runtime.evaluate", { expression: readFileSync("/axe/axe.min.js", "utf8") });
  const found = await browser.run(async () => {
    const { axe } = globalThis as unknown as { axe: { run: () => Promise<{ passes: unknown[]; violations: { id: string; nodes: { target: unknown }[] }[] }> } };
    const { passes, violations } = await axe.run();
    return { passes: passes.length, violations: violations.map((v) => [v.id, v.nodes.map((n) => n.target)]) };
  });
  check(`axe finds no violation, contrast included: ${what} (${found.passes} rules passed)`,
    found.passes > 0 && found.violations.length === 0, found.violations);
}

/** Neither the page nor its content scrolls sideways, on a desktop, a tablet and a phone. */
export async function fits(browser: Browser, what: string, shot?: { name: string; of: string }): Promise<void> {
  const found = [];
  for (const width of [1440, 800, 390]) {
    await browser.size(width);
    await sleep(200);
    found.push(await browser.run((of) => [of, ...[document.documentElement, document.querySelector("main")]
      .map((e) => e === null ? null : e.scrollWidth - e.clientWidth)], width));
    if (!shot || width !== 390) continue;
    await browser.run((of) => { document.querySelector(of)?.scrollIntoView(); }, shot.of);
    await browser.screenshot(shot.name, 900, 390);
  }
  await browser.size(1440);
  is(`nothing scrolls sideways at 1440, 800 and 390 px: ${what}`, found, [[1440, 0, 0], [800, 0, 0], [390, 0, 0]]);
}

/** A number back from the way the page writes it. */
export const number = (text = "") => Number(text.replace(/ × 10\^/, "e").replaceAll("−", "-").replaceAll(",", ""));

/** Everything the API lists, to show that nothing was added or changed. */
export async function records(): Promise<string> {
  const parts = [];
  for (const path of ["projects", "cases", "proposals", "executions", "runs", "templates"]) {
    const response = await fetch(`${base}/api/v1/${path}${path === "templates" ? "" : LIST}`);
    parts.push(`${path} ${response.status} ${await response.text()}`);
  }
  return parts.join("\n");
}

