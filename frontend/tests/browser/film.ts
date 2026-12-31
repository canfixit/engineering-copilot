// SPDX-License-Identifier: Apache-2.0
// Makes a silent, captioned video of what a real Chromium shows. The workbench runs in one browser.
// A second one sets each of its pictures between a label and a caption, and draws the pointer. With a
// stub or the assistant it also draws a border over the outermost 6 pixels.
//
// Time in the video is counted in frames, not measured. Waiting for the page or the terminal takes
// none, so every scene has exactly the length of the storyboard on any computer.
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";

import { type Browser, sleep } from "./browser.ts";

export const FPS = 15;
export const SIZE = { width: 1440, height: 1080 };
const PAGE = { width: 1440, height: 900 };

/** What stands behind a picture. Always in view, and different in text, colour and pattern. */
export type Label = "real" | "stub" | "assist" | "record";
const LABELS: Record<Label, string> = {
  real: "Real solver results · OpenFOAM v1912, archived as v0.1.0 · read only",
  stub: "ISOLATED STUB · temporary database · no CFD is run",
  assist: "OFFLINE ASSISTANCE · fixed grammar, no AI model, no network",
  record: "SEPARATE RECORD · live OpenAI check of 30 December 2026 · not used in this recording",
};
export type Scene = { seconds: number; label: Label; title: string; caption: string; play: () => Promise<void> };

const STAGE = `<style>
  * { box-sizing: border-box; margin: 0; }
  body { background: #0c1826; color: #fff; font-family: "Liberation Sans", sans-serif; overflow: hidden; }
  #label { height: 44px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; font-size: 20px; font-weight: bold; }
  #label.real { background: #0b5f57; }
  #label.stub { color: #000; background: repeating-linear-gradient(135deg, #ffc53d 0 28px, #ffb000 28px 56px); }
  #label.assist { background: repeating-linear-gradient(45deg, #4b2e83 0 28px, #573796 28px 56px); }
  #label.record { background: repeating-linear-gradient(90deg, #1f4e8c 0 28px, #265a9e 28px 56px); }
  #view { position: relative; height: 900px; background: #14263b; overflow: hidden; }
  #view img { display: block; width: 1440px; height: 900px; }
  .stub + #view::after { content: ""; position: absolute; inset: 0; border: 6px solid #ffb000; border-top: 0; }
  .assist + #view::after { content: ""; position: absolute; inset: 0; border: 6px solid #8f6bd6; border-top: 0; }
  #pointer { position: absolute; width: 30px; height: 30px; }
  #ring { position: absolute; width: 52px; height: 52px; margin: -26px; border: 5px solid #d6336c; border-radius: 50%; }
  #caption { height: 136px; padding: 0 48px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 30px; line-height: 1.35; text-wrap: balance; }
  .card { height: 100%; padding: 0 140px; display: flex; flex-direction: column; justify-content: center; gap: 28px; }
  .card h1 { font-size: 60px; } .card p { font-size: 32px; line-height: 1.4; color: #cfdceb; }
  .card.closing { gap: 22px; } .closing h1 { font-size: 46px; color: #cfdceb; } .closing p { font-size: 36px; }
  .closing .figure { font-size: 64px; font-weight: bold; color: #fff; } .closing .figure + p:not(.figure) { margin-top: 24px; }
  #view .hero { position: relative; height: 900px; }
  .hero h1 { height: 180px; padding: 0 90px; display: flex; align-items: center; justify-content: center; text-align: center; font-size: 46px; line-height: 1.25; text-wrap: balance; }
  #view .hero img { width: 1440px; height: 720px; }
  .hero div { position: absolute; left: 160px; top: 640px; width: 1090px; padding: 24px 36px; background: #0c1826; border-radius: 10px; }
  .hero p { font-size: 40px; line-height: 1.5; font-weight: bold; white-space: nowrap; }
  .flow { height: 100%; padding: 0 50px; display: flex; flex-direction: column; justify-content: center; gap: 56px; }
  .flow h1 { font-size: 46px; text-align: center; } .flow > p { font-size: 34px; text-align: center; color: #cfdceb; }
  .flow ol { display: flex; gap: 60px; padding: 0; list-style: none; }
  .flow li { position: relative; flex: 1; min-height: 250px; padding: 24px 18px; border: 2px solid #7fa8dc; border-radius: 10px; background: #1b3554; font-size: 29px; line-height: 1.35; text-align: center; display: flex; align-items: center; justify-content: center; }
  .flow li + li::before { content: "→"; position: absolute; left: -54px; top: 50%; transform: translateY(-50%); font-size: 46px; }
  .terminal { margin: 110px 70px; padding: 32px; height: 680px; background: #05080c; border: 1px solid #5b6b7d; border-radius: 8px; }
  .terminal h1 { font-size: 22px; color: #9fb2c6; margin-bottom: 36px; }
  .terminal pre { font: 24px/1.6 "Liberation Mono", monospace; white-space: pre-wrap; }
</style>
<div id="label"><span></span><span></span></div>
<div id="view"><div id="content"></div>
  <svg id="pointer" viewBox="0 0 24 24"><path d="M3 1l17 12-8 1.200 4.500 8-3.500 1.600-4.200-8L3 20z" fill="#d6336c" stroke="#fff" stroke-width="1.600"/></svg>
  <div id="ring"></div></div>
<div id="caption"></div>`;

type Place = { x: number; y: number };
type Controls = { find: (name: string, scope: string) => HTMLElement | undefined };

export class Film {
  readonly #app: Browser;
  readonly #stage: Browser;
  readonly #encoder: ChildProcess;
  #said = "";
  #frame: Buffer = Buffer.alloc(0);
  #pointer: Place = { x: 1100, y: 620 };
  #shown = false;
  #left = 0;
  /** Frames so far. */
  length = 0;
  /** The texts of the pages that are the video's own, in order. */
  readonly cards: { scene: string; texts: string[] }[] = [];
  #title = "";

  private constructor(app: Browser, stage: Browser, file: string) {
    this.#app = app;
    this.#stage = stage;
    // The only encoder in the browser's image, which Playwright brings for its own videos.
    const [name = ""] = readdirSync("/ms-playwright").filter((entry) => entry.startsWith("ffmpeg-"));
    this.#encoder = spawn(`/ms-playwright/${name}/ffmpeg-linux`, [
      "-loglevel", "error", "-n", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "pipe:0", "-an",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-c:v", "libvpx-vp9", "-crf", "28", "-b:v", "0", "-g", String(FPS * 5), "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", file,
    ], { stdio: ["pipe", "ignore", "pipe"] });
    this.#encoder.stderr?.on("data", (data: Buffer) => { this.#said += data.toString(); });
  }

  static async start(app: Browser, stage: Browser, file: string): Promise<Film> {
    await stage.size(SIZE.width, SIZE.height);
    await stage.run((html) => { document.body.innerHTML = html; }, STAGE);
    return new Film(app, stage, file);
  }

  /** One scene, filled up to its length with its last picture. */
  async scene({ seconds, label, title, caption, play }: Scene): Promise<void> {
    this.#left = seconds * FPS;
    this.#shown = false;
    this.#title = title;
    const lines = await this.#stage.run((kind, text, name, words) => {
      const strip = document.querySelector("#label") as HTMLElement;
      strip.className = kind;
      const [left, right] = strip.children;
      if (left) left.textContent = text;
      if (right) right.textContent = name;
      const below = document.querySelector("#caption") as HTMLElement;
      below.textContent = words;
      const range = document.createRange();
      range.selectNodeContents(below);
      return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
    }, label, LABELS[label], title, caption);
    if (lines < 1 || lines > 2) throw new Error(`The caption of “${title}” takes ${lines} lines in the picture`);
    await play();
    if (this.#left < FPS) throw new Error(`The scene “${title}” is too short by ${(FPS - this.#left) / FPS} s`);
    await this.#emit(this.#left);
  }

  /** Ends the file. */
  async finish(): Promise<void> {
    const ended = once(this.#encoder, "exit");
    this.#encoder.stdin?.end();
    const [code] = await ended as [number | null];
    if (code !== 0) throw new Error(`The encoder ended with ${String(code)}: ${this.#said}`);
    this.#stage.close();
  }

  async #emit(count: number): Promise<void> {
    this.length += count;
    this.#left -= count;
    const { stdin, exitCode } = this.#encoder;
    if (!stdin || exitCode !== null) throw new Error(`The encoder stopped: ${this.#said}`);
    for (let i = 0; i < count; i += 1)
      if (!stdin.write(this.#frame)) await once(stdin, "drain");
  }

  async #compose(ring = false): Promise<void> {
    await this.#stage.run(async ({ x, y }, pointer, clicked) => {
      for (const [id, visible] of [["#pointer", pointer], ["#ring", clicked]] as const) {
        const element = document.querySelector(id) as HTMLElement;
        element.style.display = visible ? "" : "none";
        element.style.left = `${x}px`;
        element.style.top = `${y}px`;
      }
      const image = document.querySelector("img");
      if (image) await image.decode();
    }, this.#pointer, this.#shown, ring);
    const { data } = await this.#stage.send("Page.captureScreenshot", { format: "jpeg", quality: 95, clip: { x: 0, y: 0, ...SIZE, scale: 1 } });
    this.#frame = Buffer.from(String(data), "base64");
  }

  /** Take the page as it is now. */
  async #take(): Promise<void> {
    const { data } = await this.#app.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, ...PAGE, scale: 1 } });
    await this.#stage.run((png) => {
      const image = document.querySelector("img") ?? document.createElement("img");
      image.src = `data:image/png;base64,${png}`;
      document.querySelector("#content")?.replaceChildren(image);
    }, String(data));
    this.#shown = true;
    await this.#compose();
  }

  async show(seconds: number): Promise<void> {
    await sleep(250); // Fonts and the last frame of the charts.
    await this.#take();
    await this.#emit(Math.round(seconds * FPS));
  }

  /**
   * A page of the video itself, and not of the workbench. A hero stands on an archived picture. A flow has its first
   * four lines in boxes with arrows between them. The closing page has its first two lines in large type.
   */
  async card(heading: string, lines: string[], kind: "card" | "terminal" | "hero" | "flow" | "closing" = "card", picture?: Buffer): Promise<void> {
    this.cards.push({ scene: this.#title, texts: [heading, ...lines] });
    const fits = await this.#stage.run(async (title, texts, name, png) => {
      const box = document.createElement("div");
      box.className = name === "closing" ? "card closing" : name;
      const h1 = document.createElement("h1");
      h1.textContent = title;
      const written = texts.map((text, i) => {
        const line = document.createElement(name === "terminal" ? "pre" : name === "flow" && i < 4 ? "li" : "p");
        line.textContent = text;
        if (name === "closing" && i < 2) line.className = "figure";
        return line;
      });
      if (name === "hero") {
        const image = document.createElement("img");
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const panel = document.createElement("div");
        panel.append(...written);
        box.append(h1, image, ...(written.length > 0 ? [panel] : []));
      } else if (name === "flow") {
        const steps = document.createElement("ol");
        steps.append(...written.slice(0, 4));
        box.append(h1, steps, ...written.slice(4));
      } else box.append(h1, ...written);
      document.querySelector("#content")?.replaceChildren(box);
      const { top, bottom } = (document.querySelector("#view") as HTMLElement).getBoundingClientRect();
      return [...box.querySelectorAll("*")].every((element) => {
        const own = element.getBoundingClientRect();
        return own.top >= top && own.bottom <= bottom && element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight + 1;
      });
    }, heading, lines, kind, picture?.toString("base64") ?? "");
    if (!fits) throw new Error(`The page “${heading}” is cut off in the picture`);
    this.#shown = false;
    await this.#compose();
  }

  async #moveTo(to: Place): Promise<void> {
    const from = this.#pointer;
    const steps = 9;
    for (let i = 1; i <= steps; i += 1) {
      const part = (1 - Math.cos(Math.PI * i / steps)) / 2;
      this.#pointer = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      await this.#compose();
      await this.#emit(1);
    }
    await this.#app.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...to });
  }

  /** Scrolls until the element is where `block` says, in view of the audience. */
  async scroll(selector: string, block: "start" | "center" | "nearest" = "start"): Promise<void> {
    await this.#scroll("", selector, block);
  }

  async #scroll(name: string, scope: string, block: ScrollLogicalPosition): Promise<void> {
    const far = await this.#app.run((wanted, within, where) => {
      const found = wanted === "" ? document.querySelector(within)
        : (globalThis as unknown as { controls: Controls }).controls.find(wanted, within);
      if (!found) throw new Error(`Nothing to scroll to: ${wanted} ${within}`);
      const parents: Element[] = [];
      for (let e = found.parentElement; e; e = e.parentElement) parents.push(e);
      const before = parents.map((e) => e.scrollTop);
      found.scrollIntoView({ block: where, behavior: "instant" });
      const moves = parents.map((element, i) => ({ element, from: before[i] ?? 0, to: element.scrollTop })).filter((m) => m.from !== m.to);
      for (const { element, from } of moves) element.scrollTop = from;
      Object.assign(globalThis, { moves });
      return Math.max(0, ...moves.map((m) => Math.abs(m.to - m.from)));
    }, name, scope, block);
    const steps = far === 0 ? 0 : far < 200 ? 6 : 14;
    for (let i = 1; i <= steps; i += 1) {
      await this.#app.run((part) => {
        for (const { element, from, to } of (globalThis as unknown as { moves: { element: Element; from: number; to: number }[] }).moves)
          element.scrollTop = from + (to - from) * part;
      }, (1 - Math.cos(Math.PI * i / steps)) / 2);
      await this.#take();
      await this.#emit(1);
    }
  }

  /** Point at a control, or at the middle of an element if there is no name. */
  async point(name: string, scope: string): Promise<Place> {
    await this.#app.until(`${name || "something"} in ${scope}`, (wanted, within) => {
      const found = wanted === "" ? document.querySelector(within)
        : (globalThis as unknown as { controls: Controls }).controls.find(wanted, within);
      return found !== null && found !== undefined && !found.matches(":disabled");
    }, name, scope);
    await this.#scroll(name, scope, "nearest");
    const place = await this.#app.run((wanted, within) => {
      const found = (wanted === "" ? document.querySelector(within)
        : (globalThis as unknown as { controls: Controls }).controls.find(wanted, within)) as Element;
      const { x, y, width, height } = found.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, name, scope);
    await this.#moveTo(place);
    return place;
  }

  /** Click with the pointer, and show the page once `done` is true. */
  async click(name: string, scope: string, done: () => boolean = () => true): Promise<void> {
    const place = await this.point(name, scope);
    await this.#compose(true);
    await this.#emit(3);
    for (const type of ["mousePressed", "mouseReleased"])
      await this.#app.send("Input.dispatchMouseEvent", { type, ...place, button: "left", clickCount: 1 });
    await this.#app.until(`the page after ${name}`, done);
    await this.show(.4);
  }

  /** Text appears a few letters at a time. */
  async type(name: string, text: string, scope: string): Promise<void> {
    await this.click(name, scope);
    for (let i = 0; i < text.length; i += 3) {
      await this.#app.send("Input.insertText", { text: text.slice(i, i + 3) });
      await this.#take();
      await this.#emit(1);
    }
  }

  /** The list of a select is drawn by the system and not by the page, so only its new value is seen. */
  async pick(name: string, option: string, scope: string): Promise<void> {
    await this.point(name, scope);
    const chosen = await this.#app.run((wanted, within, text) => {
      const select = (globalThis as unknown as { controls: Controls }).controls.find(wanted, within) as HTMLSelectElement;
      const found = [...select.options].find((o) => o.textContent === text);
      if (!found) return [...select.options].map((o) => o.textContent).join(" | ");
      select.value = found.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return null;
    }, name, scope, option);
    if (chosen !== null) throw new Error(`${option} is not offered for ${name}: ${chosen}`);
    await this.show(.4);
  }
}
