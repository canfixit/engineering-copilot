// SPDX-License-Identifier: Apache-2.0
// Drives a real Chromium with its debugging protocol, so no package has to be installed. Knows
// nothing about the workbench: it acts as a person does, and keeps a record of every request.
import { type ChildProcess, spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const TIMEOUT = 30_000;
type Json = Record<string, unknown>;

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One request of the page, with what became of it. */
export type Asked = {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly body: string | null;
  readonly key: string | null;
  /** The headers as they left the browser, which adds some of them itself. */
  headers: Record<string, string>;
  status: number | null;
  /** The whole answer has arrived, or none will. */
  finished: boolean;
  replayed: boolean;
  /** What the test did to it, and whether the test sent it instead of the page's own code. */
  staged: Staged | null;
  readonly probe: boolean;
};
/** "lost" lets it arrive and throws the answer away. "offline" never sends it. */
export type Staged = "lost" | "offline";

const lower = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

export class Browser {
  readonly #process: ChildProcess;
  readonly #socket: WebSocket;
  readonly #waiting = new Map<number, (message: Json) => void>();
  readonly #requests = new Map<string, Asked>();
  /** The headers can be reported before the request itself. */
  readonly #headers = new Map<string, Record<string, string>>();
  #next = 0;
  #session = "";
  /** Only added to, across every page, so that the last checks see all of them. */
  readonly asked: Asked[] = [];
  /** Exceptions, and what the content security policy refused. A refused request is no complaint. */
  readonly complaints: string[] = [];
  /** What to do with a write. */
  stage: (request: Asked) => Staged | null = () => null;
  /** Set while the test acts as somebody else than the person at the page. */
  probing = false;

  private constructor(process: ChildProcess, socket: WebSocket) {
    this.#process = process;
    this.#socket = socket;
    socket.addEventListener("message", ({ data }) => { this.#receive(JSON.parse(String(data)) as Json); });
  }

  static async open(): Promise<Browser> {
    const [name = ""] = readdirSync("/ms-playwright").filter((entry) => entry.startsWith("chromium_headless_shell-"));
    // The container has no capabilities, which Chromium's own sandbox would need. It loads only
    // pages of this repository, and has no route to the internet.
    const process = spawn(`/ms-playwright/${name}/chrome-headless-shell-linux64/chrome-headless-shell`, [
      "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", "--user-data-dir=/tmp/chromium", "about:blank",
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
    const browser = new Browser(process, socket);
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    browser.#session = String(sessionId);
    for (const domain of ["Page", "Runtime", "Log", "Network"]) await browser.send(`${domain}.enable`);
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    return browser;
  }

  close(): void {
    this.#process.kill();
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
    switch (message.method) {
      case "Fetch.requestPaused":
        void this.#paused(params);
        break;
      case "Network.requestWillBeSentExtraInfo": {
        const [id, headers] = [String(params.requestId), lower(params.headers as Record<string, string>)];
        this.#headers.set(id, headers);
        const known = this.#requests.get(id);
        if (known) known.headers = headers;
        break;
      }
      case "Network.responseReceivedExtraInfo": {
        // Also for an answer that the browser keeps from the page, which is not paused below.
        const known = this.#requests.get(String(params.requestId));
        if (known) known.status = Number(params.statusCode);
        break;
      }
      case "Runtime.exceptionThrown":
        if (!this.probing) this.complaints.push(JSON.stringify(params.exceptionDetails));
        break;
      case "Log.entryAdded": {
        const { level, source, text } = params.entry as Record<string, string>;
        if (level === "error" && source !== "network" && !this.probing) this.complaints.push(`${source ?? ""}: ${text ?? ""}`);
      }
    }
  }

  async #paused(params: Json): Promise<void> {
    const { requestId } = params;
    const id = String(params.networkId ?? requestId);
    if ("responseStatusCode" in params || "responseErrorReason" in params) {
      const request = this.#requests.get(id);
      if (request && typeof params.responseStatusCode === "number") {
        const headers = (params.responseHeaders ?? []) as { name: string; value: string }[];
        request.replayed = headers.some((h) => h.name.toLowerCase() === "idempotency-replayed" && h.value === "true");
        request.status = params.responseStatusCode;
        request.finished = true;
      }
      await (request?.staged === "lost"
        ? this.#answer("Fetch.failRequest", { requestId, errorReason: "ConnectionReset" })
        : this.#answer("Fetch.continueRequest", { requestId }));
      return;
    }
    const { url, method, postData, headers } = params.request as
      { url: string; method: string; postData?: string; headers: Record<string, string> };
    const { pathname, search } = new URL(url);
    const request: Asked = {
      method, url, path: pathname + search, body: postData ?? null, key: lower(headers)["idempotency-key"] ?? null,
      headers: this.#headers.get(id) ?? lower(headers), status: null, finished: false, replayed: false, staged: null, probe: this.probing,
    };
    this.#requests.set(id, request);
    this.asked.push(request);
    if (method !== "GET") request.staged = this.stage(request);
    if (request.staged === "offline") request.finished = true;
    await (request.staged === "offline"
      ? this.#answer("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" })
      : this.#answer("Fetch.continueRequest", { requestId, interceptResponse: method !== "GET" }));
  }

  async #answer(method: string, params: Json): Promise<void> {
    try {
      await this.send(method, params);
    } catch (error) {
      if (!String(error).includes("Invalid InterceptionId")) throw error; // The page has given it up.
    }
  }

  /** Run a function in the page. It can use nothing from the calling file but its arguments. */
  async run<A extends unknown[], R>(what: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
    const expression = `(${what.toString()})(...${JSON.stringify(args)})`;
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
    return (result as { value: Awaited<R> }).value;
  }

  async until<A extends unknown[]>(what: string, test: (...args: A) => boolean, ...args: A): Promise<void> {
    for (const start = Date.now(); Date.now() - start < TIMEOUT; await sleep(50))
      if (await this.run(test, ...args)) return;
    const page = await this.run(() => (document.querySelector("main") ?? document.body).innerText.slice(0, 3000));
    throw new Error(`Nothing after ${TIMEOUT / 1000} s: ${what}. The page: ${page}`);
  }

  async open(url: string): Promise<void> {
    await this.send("Page.navigate", { url });
    await this.until(url, (wanted) => location.href === wanted && document.readyState === "complete", url);
  }

  async size(width: number, height = 900): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  }

  /** Press the pointer at the centre of the first element with this text, once it can be used. */
  async click(selector: string, text: string, times = 1): Promise<void> {
    await this.until(`${selector} "${text}"`, (query, wanted) => {
      const found = [...document.querySelectorAll<HTMLElement>(query)].find((e) => e.innerText.trim() === wanted);
      if (!found || found.matches(":disabled")) return false;
      found.scrollIntoView({ block: "center" });
      return true;
    }, selector, text);
    const place = await this.run((query, wanted) => {
      const box = [...document.querySelectorAll<HTMLElement>(query)].find((e) => e.innerText.trim() === wanted)?.getBoundingClientRect();
      return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
    }, selector, text);
    if (!place) throw new Error(`${selector} "${text}" has gone`);
    // Sent without waiting in between, as fast as a double click.
    await Promise.all(Array.from({ length: times }, (_, i) => ["mousePressed", "mouseReleased"].map((type) =>
      this.send("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: i + 1 }))).flat());
  }

  /** Type into the field with this label, instead of what it holds. */
  async fill(form: string, label: string, text: string): Promise<void> {
    await this.until(`the field ${label}`, (scope, wanted) => {
      const labelled = [...document.querySelectorAll<HTMLLabelElement>(`${scope} label`)]
        .find((l) => l.innerText.replace("(optional)", "").trim() === wanted);
      const field = labelled?.control;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) || field.matches(":disabled")) return false;
      field.focus();
      field.select();
      return document.activeElement === field;
    }, form, label);
    await this.send("Input.insertText", { text });
  }

  /** Choose the option with this text in the list with this label. */
  async choose(form: string, label: string, option: string): Promise<void> {
    await this.until(`${option} in the list ${label}`, (scope, wanted, text) => {
      const labelled = [...document.querySelectorAll<HTMLLabelElement>(`${scope} label`)]
        .find((l) => (l.firstChild?.textContent ?? "").trim() === wanted);
      const list = labelled?.control;
      const found = list instanceof HTMLSelectElement && !list.matches(":disabled")
        ? [...list.options].find((o) => o.text === text) : undefined;
      if (!(list instanceof HTMLSelectElement) || !found) return false;
      list.value = found.value;
      list.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, form, label, option);
  }

  /** The text of one part of the page, or null if it is not there. */
  text(selector: string): Promise<string | null> {
    return this.run((query) => document.querySelector<HTMLElement>(query)?.innerText ?? null, selector);
  }

  async says(selector: string, ...texts: string[]): Promise<void> {
    await this.until(`${selector} with ${texts.join(" | ")}`, (query, wanted) => {
      const found = document.querySelector<HTMLElement>(query)?.innerText;
      return found !== undefined && wanted.every((text) => found.includes(text));
    }, selector, texts);
  }

  /** WebP, because the repository has a size limit. Starts at the top of `selector`. */
  async screenshot(file: string, selector: string, height = 900, width = 1440): Promise<void> {
    await this.size(width, height);
    await this.run((query) => { document.querySelector(query)?.scrollIntoView({ block: "start" }); }, selector);
    await sleep(300);
    const y = await this.run(() => scrollY); // In a narrow window the page scrolls, not its panes.
    const { data } = await this.send("Page.captureScreenshot", { format: "webp", quality: 45, clip: { x: 0, y, width, height, scale: 1 } });
    writeFileSync(file, Buffer.from(String(data), "base64"));
    await this.size(1440);
  }

  /** The rules of axe that the page breaks, contrast included, and how many it keeps. */
  async axe(script: string): Promise<{ passes: number; violations: unknown[] }> {
    await this.send("Runtime.evaluate", { expression: readFileSync(script, "utf8") });
    return this.run(async () => {
      type Found = { passes: unknown[]; violations: { id: string; nodes: { target: unknown }[] }[] };
      const { passes, violations } = await (globalThis as unknown as { axe: { run: () => Promise<Found> } }).axe.run();
      return { passes: passes.length, violations: violations.map((v) => [v.id, v.nodes.map((n) => n.target)]) };
    });
  }
}
