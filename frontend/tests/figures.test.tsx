// SPDX-License-Identifier: Apache-2.0
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";

import type { Artifact, Assessment } from "../src/api/client";
import type { Drawing, Overlay } from "../src/chartjs";
import { App } from "../src/components/App";
import type { Plot } from "../src/plots";
import type { View } from "../src/view";
import {
  archived0, archived5, archivedFailed, body, failed, imageOf, list, type Override, page, serve,
  synthetic, syntheticUnconverged,
} from "./api";
import { csv, HISTORY, WALL } from "./csv";
import { resized } from "./setup";

// jsdom has no canvas. This stands in for the drawing only, and records what it is told.
const drawn: { plot: Plot; synthetic: boolean; view?: View; hidden?: ReadonlySet<string>; overlay?: Overlay }[] = [];
vi.mock("../src/chartjs", () => ({
  draw: (_: HTMLCanvasElement, plot: Plot, isSynthetic: boolean): Drawing => {
    const record: (typeof drawn)[number] = { plot, synthetic: isSynthetic };
    drawn.push(record);
    return {
      area: () => ({ left: 0, top: 0, right: 1000, bottom: 100 }),
      show: (view, hidden) => { Object.assign(record, { view, hidden }); },
      overlay: (overlay) => { record.overlay = overlay; },
      destroy: () => {},
    };
  },
}));
const latest = () => {
  const last = drawn.at(-1);
  if (!last) throw new Error("Nothing was drawn");
  return last;
};
beforeEach(() => { drawn.length = 0; });

type Of = typeof archived5;
const file = (of: Of, name: string) => imageOf(of, name);
const FILES = {
  [file(archived5, "history-5.csv")]: csv(HISTORY),
  [file(archived5, "wall-5.csv")]: csv(WALL),
};
function open(of: Of, overrides: Record<string, Override> = {}) {
  window.history.replaceState(null, "", `/${of.search}`);
  const requests = serve({ ...FILES, ...overrides });
  render(<App />);
  return requests;
}
const main = () => within(screen.getByRole("main"));
const choose = async (name: string) => { await userEvent.click(await main().findByRole("button", { name })); };
const chart = () => main().findByRole("group", { name: /, chart\./ });

test("the charts read the selected run's own files", async () => {
  const requests = open(archived5);
  await choose("Residuals");
  await chart();
  expect(latest().plot.title).toBe("Initial residuals");
  await choose("Cd history");
  expect(latest().plot.series.map((s) => s.name)).toEqual(["Cd"]);
  await choose("Surface Cp");
  await chart();
  expect(latest().plot.markers).toHaveLength(1);
  expect(main().getByText(/suction peak is unsuitable/)).toBeTruthy();
  expect(main().getByText("baseline/data/wall-5.csv")).toBeTruthy();
  const files = requests.filter((r) => r.endsWith("/content"));
  expect(files.sort()).toEqual(
    ["pressure-aoa5.png", "history-5.csv", "wall-5.csv"].map((n) => `GET /api/v1${file(archived5, n)}`).sort(),
  );
});

test("values are read with the pointer and with the keyboard", async () => {
  open(archived5);
  await choose("Cl history");
  const group = await chart();
  const canvas = group.querySelector("canvas") as HTMLCanvasElement;
  fireEvent.pointerMove(canvas, { clientX: 1000, clientY: 50 });
  expect(main().getByText("0.527214", { selector: ".readout b" }).title).toBe("0.527213642142");
  expect(latest().overlay?.cursor?.x).toBe(2000);
  fireEvent.pointerLeave(canvas);
  expect(latest().overlay?.cursor).toBeNull();
  group.focus();
  await userEvent.keyboard("{Home}{ArrowRight}");
  expect(latest().overlay?.cursor?.x).toBe(2);
});

const readout = () => document.querySelector(".readout")?.textContent ?? "";
const press = async (keys: string) => { (await chart()).focus(); await userEvent.keyboard(keys); };
/** Both the text and the drawing, which must agree. */
const nothingRead = (text: RegExp) => {
  expect(latest().overlay?.cursor).toBeNull();
  expect(readout()).toMatch(text);
};
async function canvasOf() {
  const canvas = (await chart()).querySelector("canvas") as HTMLCanvasElement;
  canvas.setPointerCapture = () => {};
  return canvas;
}
function dragOn(canvas: HTMLElement, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(canvas, { clientX: from[0], clientY: from[1], button: 0 });
  fireEvent.pointerMove(canvas, { clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(canvas, { clientX: to[0], clientY: to[1] });
}

test("a reading leaves with its iteration, and only visible iterations are read", async () => {
  open(archived5);
  await choose("Cl history");
  await press("{Home}");
  expect(readout()).toMatch(/^Iteration 1 Cl 8\.78276683065/);
  await press("+");
  nothingRead(/^Point at the chart/);
  await press("{Home}");
  expect(latest().overlay?.cursor?.x).toBe(335); // The view begins at 334.17.
  expect(readout()).toMatch(/^Iteration 335/);
  await press("{ArrowLeft}");
  expect(latest().overlay?.cursor?.x).toBe(335);
  await press("{End}");
  expect(latest().overlay?.cursor?.x).toBe(1666); // It ends at 1666.83.
  await press("{Home}");
  await userEvent.click(main().getByRole("button", { name: "Pan" }));
  dragOn(await canvasOf(), [500, 50], [400, 50]);
  nothingRead(/./);
  await press("{Home}");
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  nothingRead(/./);
});

test("a range between two iterations reads nothing and says so", async () => {
  open(archived5);
  await choose("Cl history");
  const canvas = await canvasOf();
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  dragOn(canvas, [506, 50], [515, 50]);
  expect(latest().view?.x[0]).toBeGreaterThan(1951);
  expect(latest().view?.x[1]).toBeLessThan(1952);
  fireEvent.pointerMove(canvas, { clientX: 500, clientY: 50 });
  nothingRead(/No recorded value lies in this range/);
  await press("{Home}");
  nothingRead(/No recorded value lies in this range/);
});

test("a surface station outside the view is not read as the nearest one", async () => {
  open(archived5);
  await choose("Surface Cp");
  await press("+++++{Home}");
  for (let i = 0; i < 12; i++) {
    const { view, overlay } = latest();
    for (const point of overlay?.cursor?.points ?? []) {
      expect(point.x).toBeGreaterThanOrEqual(view?.x[0] ?? NaN);
      expect(point.x).toBeLessThanOrEqual(view?.x[1] ?? NaN);
    }
    expect(overlay?.cursor).toBeTruthy();
    await press("{ArrowRight}");
  }
});

test("a click keeps the exact values after the pointer has left", async () => {
  open(archived5);
  await choose("Cl history");
  const canvas = await canvasOf();
  fireEvent.pointerMove(canvas, { clientX: 1000, clientY: 50 });
  expect(readout()).toMatch(/^Iteration 2,000 Cl 0\.527214$/);
  dragOn(canvas, [1000, 50], [1000, 50]);
  fireEvent.pointerMove(canvas, { clientX: 300, clientY: 99 });
  fireEvent.pointerLeave(canvas);
  expect(readout()).toMatch(/^Iteration 2,000 Cl 0\.527213642142$/);
  expect(latest().overlay?.cursor?.x).toBe(2000);
  await press("+");
  nothingRead(/^Point at the chart/);
  await press("0");
  expect(readout()).toMatch(/0\.527213642142$/);
  await userEvent.click(main().getByRole("button", { name: "Clear reading" }));
  nothingRead(/^Point at the chart/);
  expect(document.activeElement).toBe(await chart());
  dragOn(canvas, [1000, 50], [1000, 50]);
  dragOn(canvas, [1000, 50], [1000, 50]);
  fireEvent.pointerLeave(canvas);
  nothingRead(/^Point at the chart/);
});

test("the keyboard reads exact values, at a wall station too", async () => {
  open(archived5);
  await choose("Cl history");
  await press("{Home}");
  expect(readout()).toMatch(/^Iteration 1 Cl 8\.78276683065$/);
  fireEvent.pointerLeave(await canvasOf());
  expect(readout()).toMatch(/8\.78276683065$/);
  await choose("Surface Cp");
  await press("{Home}{ArrowRight}");
  expect(readout()).toMatch(
    /^x\/c 2\.409308193033 × 10\^−4 Upper surface −0\.5395974864511112 Lower surface 0\.3092624874733333$/,
  );
});

test("in Pan mode the arrow keys move a surface chart to its suction peak", async () => {
  open(archived5);
  await choose("Surface Cp");
  expect((await chart()).getAttribute("aria-label")).toMatch(/Arrow keys inspect values/);
  await userEvent.click(main().getByRole("button", { name: "Pan" }));
  expect((await chart()).getAttribute("aria-label")).toMatch(/Arrow keys move the view/);
  expect(readout()).toMatch(/arrow keys, to move the chart/);
  const peak = { x: 0.008697037876715, y: -1.7558779622533331 };
  const { full } = latest().plot;
  await press("+");
  const zoomed = latest().view ?? full;
  expect(zoomed.x[0]).toBeGreaterThan(peak.x);
  expect(zoomed.y[0]).toBeGreaterThan(peak.y);
  await press("{ArrowUp}");
  // Suction is upwards, so moving up shows lower Cp.
  expect(latest().view?.y[0]).toBeLessThan(zoomed.y[0]);
  expect(latest().view?.x).toEqual(zoomed.x);
  await press("{ArrowLeft}");
  expect(latest().view?.x[0]).toBeLessThan(zoomed.x[0]);
  await press("{ArrowUp>12/}{ArrowLeft>12/}");
  const { x, y } = latest().view ?? full;
  expect(x[0]).toBeCloseTo(full.x[0], 9);
  expect(y[0]).toBeCloseTo(full.y[0], 9);
  expect(x[1] - x[0]).toBeCloseTo(zoomed.x[1] - zoomed.x[0], 9);
  expect(peak.x > x[0] && peak.x < x[1] && peak.y > y[0] && peak.y < y[1]).toBe(true);
  await press("{Home}");
  expect(latest().overlay?.cursor?.x).toBe(0.0000481898794838);
  await press("{ArrowDown>30/}{ArrowRight>30/}");
  expect(latest().view?.x[1]).toBeCloseTo(full.x[1], 9);
  expect(latest().view?.y[1]).toBeCloseTo(full.y[1], 9);
  await userEvent.click(main().getByRole("button", { name: "Box zoom" }));
  const before = latest().view;
  await press("{ArrowLeft}");
  expect(latest().view).toBe(before);
  expect(latest().overlay?.cursor).toBeTruthy();
});

test.each(["Cl history", "Residuals"])("in Pan mode the up arrow shows higher values of the %s chart", async (name) => {
  open(archived5);
  await choose(name);
  await userEvent.click(await main().findByRole("button", { name: "Pan" }));
  await press("+");
  const { full, y: axis } = latest().plot;
  const before = latest().view ?? full;
  const size = ([low, high]: [number, number]) => axis.log ? high / low : high - low;
  await press("{ArrowUp}{ArrowRight}");
  const after = latest().view ?? full;
  expect(after.y[0]).toBeGreaterThan(before.y[0]);
  expect(after.x[0]).toBeGreaterThan(before.x[0]);
  expect(size(after.y) / size(before.y)).toBeCloseTo(1, 9);
  await press("{ArrowUp>30/}");
  expect((latest().view ?? full).y[1] / full.y[1]).toBeCloseTo(1, 9);
  await press("{ArrowDown>30/}");
  expect((latest().view ?? full).y[0] / full.y[0]).toBeCloseTo(1, 9);
});

test("dragging zooms, reset shows everything again", async () => {
  open(archived5);
  await choose("Residuals");
  const canvas = (await chart()).querySelector("canvas") as HTMLCanvasElement;
  canvas.setPointerCapture = () => {};
  const { full } = latest().plot;
  const drag = (x: number, y: number) => {
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 20, button: 0 });
    fireEvent.pointerMove(canvas, { clientX: x, clientY: y });
    fireEvent.pointerUp(canvas, { clientX: x, clientY: y });
  };
  drag(600, 70);
  const { x, y } = latest().view ?? full;
  expect(x[0]).toBeCloseTo(1 + 0.1 * 1999, 6);
  expect(x[1]).toBeCloseTo(1 + 0.6 * 1999, 6);
  expect(y[1]).toBeLessThan(full.y[1]);
  expect(y[0]).toBeGreaterThan(full.y[0]);
  await userEvent.click(main().getByRole("button", { name: "Reset" }));
  expect(latest().view).toEqual(full);
  drag(103, 21);
  expect(latest().view).toEqual(full);
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  expect(latest().view?.x).toEqual([1901, 2000]);
});

test("the chart says which recorded range it shows, and where the final window is", async () => {
  open(archived5);
  await choose("Cl history");
  const group = await chart();
  const range = () => document.getElementById(group.getAttribute("aria-describedby") ?? "")?.textContent;
  const final = "Shaded: the assessed final window, iterations 1,901 to 2,000.";
  expect(range()).toBe(`Showing the full range, iterations 1 to 2,000. ${final}`);
  await press("+"); // The view is 334.17 to 1666.83.
  expect(range()).toBe(`Showing iterations 335 to 1,666 of 1 to 2,000. ${final}`);
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  expect(range()).toBe(`Showing iterations 1,901 to 2,000 of 1 to 2,000. ${final}`);
  await press("0");
  const canvas = await canvasOf();
  dragOn(canvas, [0, 20], [1000, 70]);
  expect(range()).toBe(`Showing iterations 1 to 2,000, but not its full height. ${final}`);
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  dragOn(canvas, [506, 50], [515, 50]);
  expect(range()).toBe(`Showing no recorded value, of iterations 1 to 2,000. ${final}`);
});

test("without a recorded final window there is no shortcut to one, and the chart says why", async () => {
  const assessment = { ...(body(archived5.assessment) as Assessment), final_window: null };
  open(archived5, {
    [archived5.assessment]: { status: 200, body: assessment },
    [file(archived5, "history-5.csv")]: csv(HISTORY.split("\n").slice(0, 1951).join("\n")),
  });
  await choose("Cl history");
  await chart();
  expect(main().queryByRole("button", { name: "Final window" })).toBeNull();
  expect(main().getByText(/no assessed final window/)).toBeTruthy();
  expect(latest().plot.series[0]?.points).toHaveLength(1950);
});

test("without its assessment a history is drawn and says that it has no final window", async () => {
  open(archived5, { [archived5.assessment]: failed(500, "internal_error", "An internal error occurred.") });
  await choose("Cl history");
  await chart();
  expect(main().queryByRole("button", { name: "Final window" })).toBeNull();
  expect(main().getByText(/its final window is not offered here/)).toBeTruthy();
});

test("a curve can be hidden", async () => {
  open(archived5);
  await choose("Surface Cp");
  await chart();
  await userEvent.click(main().getByRole("button", { name: "Lower surface" }));
  expect([...(latest().hidden ?? [])]).toEqual(["Lower surface"]);
});

test("every way to reset also shows hidden curves again", async () => {
  open(archived5);
  await choose("Cl history");
  const canvas = await canvasOf();
  const reset = () => main().getByRole<HTMLButtonElement>("button", { name: "Reset" });
  const ways = [
    () => userEvent.click(reset()),
    () => press("0"),
    () => { fireEvent.doubleClick(canvas); return Promise.resolve(); },
  ];
  for (const way of ways) {
    expect(reset().disabled).toBe(true);
    await userEvent.click(main().getByRole("button", { name: "Cl" }));
    expect([...(latest().hidden ?? [])]).toEqual(["Cl"]);
    expect(reset().disabled).toBe(false);
    await press("+");
    await way();
    expect([...(latest().hidden ?? [])]).toEqual([]);
    expect(latest().view).toEqual(latest().plot.full);
    expect(main().getByRole("button", { name: "Cl" }).getAttribute("aria-pressed")).toBe("true");
  }
  expect(reset().disabled).toBe(true);
});

test("Reset leaves the keyboard at the chart, small and expanded, and says what it does", async () => {
  open(archived5);
  await choose("Cl history");
  await chart();
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  const button = main().getByRole("button", { name: "Reset" });
  expect(button.title).toBe("Show the full range and every curve");
  button.focus();
  await userEvent.keyboard("{Enter}");
  expect(latest().view).toEqual(latest().plot.full);
  // The button is disabled now, and would drop the focus.
  expect(document.activeElement).toBe(await chart());
  await userEvent.click(main().getByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog"));
  await userEvent.click(dialog.getByRole("button", { name: "Zoom in" }));
  dialog.getByRole("button", { name: "Reset" }).focus();
  await userEvent.keyboard(" ");
  expect(document.activeElement).toBe(dialog.getByRole("group", { name: /, chart\./ }));
});

test("hidden curves stay hidden in the expanded chart and back, and not in another chart", async () => {
  open(archived5);
  await choose("Surface Cp");
  await chart();
  await userEvent.click(main().getByRole("button", { name: "Lower surface" }));
  await userEvent.click(main().getByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog"));
  const shown = (of: typeof dialog, name: string) => of.getByRole("button", { name }).getAttribute("aria-pressed");
  expect([shown(dialog, "Upper surface"), shown(dialog, "Lower surface")]).toEqual(["true", "false"]);
  expect([...(latest().hidden ?? [])]).toEqual(["Lower surface"]);
  await userEvent.click(dialog.getByRole("button", { name: "Lower surface" }));
  await userEvent.click(dialog.getByRole("button", { name: "Upper surface" }));
  await userEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect([shown(main(), "Upper surface"), shown(main(), "Lower surface")]).toEqual(["false", "true"]);
  await choose("Wall y+");
  await chart();
  expect([shown(main(), "Upper surface"), shown(main(), "Lower surface")]).toEqual(["true", "true"]);
  expect([...(latest().hidden ?? [])]).toEqual([]);
});

test("archived figures of both angles say so, and those of one do not", async () => {
  open(archived5);
  await choose("Residuals and forces, 0° and 5°");
  expect(await main().findByText(/draws both angles, 0° and 5°/)).toBeTruthy();
  await choose("Surface pressure and y+, 0° and 5°");
  expect(await main().findByText(/draws both angles/)).toBeTruthy();
  await choose("Speed");
  expect(await main().findByRole("img", { name: /^Speed/ })).toBeTruthy();
  expect(main().queryByText(/draws both angles/)).toBeNull();
});

test("a figure expands with its provenance and closes with Escape", async () => {
  open(archived5);
  await userEvent.click(await main().findByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog", { name: "Pressure, v0.1.0/aoa5" }));
  expect(dialog.getByText("Archived")).toBeTruthy();
  expect(dialog.getByText("Not validated")).toBeTruthy();
  expect(dialog.getByText("baseline/figures/pressure-aoa5.png")).toBeTruthy();
  const picture = dialog.getByRole("img", { name: /^Pressure/ });
  await userEvent.click(dialog.getByRole("button", { name: "Zoom in" }));
  expect(picture.style.transform).toContain("scale(1.5)");
  Object.defineProperty(picture, "naturalWidth", { value: 1200 });
  fireEvent.load(picture);
  expect(dialog.getByRole("img", { name: "Colour scale of this figure" })).toBeTruthy();
  await userEvent.click(dialog.getByRole("button", { name: "Reset" }));
  expect(picture.style.transform).toContain("scale(1)");
  expect(dialog.queryByRole("img", { name: "Colour scale of this figure" })).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

/** The expanded pressure image, 1200 x 600, in a frame whose size a test can change. */
async function pictureIn(width: number, height: number) {
  open(archived5);
  await userEvent.click(await main().findByRole("button", { name: "Expand" }));
  const stage = screen.getByRole("group", { name: /zoomable picture/ });
  const image = within(stage).getByRole<HTMLImageElement>("img", { name: /^Pressure/ });
  const frame = { width, height };
  stage.getBoundingClientRect = () => new DOMRect(0, 0, frame.width, frame.height);
  stage.setPointerCapture = () => {};
  Object.defineProperty(image, "naturalWidth", { value: 1200 });
  Object.defineProperty(image, "naturalHeight", { value: 600 });
  fireEvent.load(image);
  act(resized);
  // jsdom keeps six digits of a percentage.
  const transform = () => {
    const [x = NaN, y = NaN, scale = NaN] = (image.style.transform.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number);
    return { x: x * frame.width / 100, y: y * frame.height / 100, scale };
  };
  return {
    stage,
    /** How far the picture's centre is from the frame's, in pixels. */
    transform,
    resize: (w: number, h: number) => { Object.assign(frame, { width: w, height: h }); act(resized); },
    press: (keys: string) => { stage.focus(); return userEvent.keyboard(keys); },
  };
}

test("a picture in a tall frame cannot be moved out of it", async () => {
  // Contained, it is 400 x 200. At 3.375 times it is 1350 x 675 in a frame of 400 x 650.
  const { stage, transform, press: type } = await pictureIn(400, 650);
  await type("+++{ArrowUp>12/}");
  expect(transform().scale).toBe(3.375);
  expect(transform().y).toBeCloseTo(12.5, 3);
  expect(transform().x).toBeCloseTo(0, 3);
  await type("{ArrowDown>12/}{ArrowLeft>20/}");
  expect(transform().y).toBeCloseTo(-12.5, 3);
  expect(transform().x).toBeCloseTo(475, 3);
  dragOn(stage, [200, 300], [-2000, 2000]);
  expect(transform().x).toBeCloseTo(-475, 3);
  expect(transform().y).toBeCloseTo(12.5, 3);
  // At 1.5 times it is 300 high, less than the frame, so it stays in the middle.
  await type("0+{ArrowUp>5/}");
  expect(transform()).toMatchObject({ y: 0, scale: 1.5 });
  // The wheel zooms around the pointer, here above and beside the picture.
  await type("0");
  for (let i = 0; i < 3; i++) fireEvent.wheel(stage, { deltaY: -1, clientX: 0, clientY: 0 });
  expect(transform().scale).toBe(3.375);
  expect(transform().x).toBeCloseTo(475, 3);
  expect(transform().y).toBeCloseTo(12.5, 3);
});

test("a picture in a wide frame cannot be moved out of it", async () => {
  // Contained, it is 800 x 400. At 1.5 times it is 1200 x 600, as wide as the frame.
  const { transform, press: type } = await pictureIn(1200, 400);
  await type("+{ArrowLeft>9/}{ArrowUp>9/}");
  expect(transform().x).toBeCloseTo(0, 3);
  expect(transform().y).toBeCloseTo(100, 3);
  await type("+{ArrowRight>9/}");
  expect(transform().x).toBeCloseTo(-300, 3);
});

test("a picture stays in its frame when the frame changes, as in full screen", async () => {
  const { transform, resize, press: type } = await pictureIn(1200, 400);
  await type("+{ArrowUp>9/}");
  resize(400, 650);
  expect(transform()).toMatchObject({ y: 0, scale: 1.5 });
  resize(1200, 600);
  await type("0+{ArrowUp>9/}");
  expect(transform().y).toBeCloseTo(150, 3);
  resize(1200, 700);
  expect(transform().y).toBeCloseTo(100, 3);
  // Moving starts from what is seen, not from where the picture was before.
  await type("{ArrowDown}");
  expect(transform().y).toBeCloseTo(30, 3);
});

test("the expanded chart keeps the zoom of the small one", async () => {
  open(archived5);
  await choose("Cl history");
  await chart();
  await userEvent.click(main().getByRole("button", { name: "Final window" }));
  await userEvent.click(main().getByRole("button", { name: "Expand" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(latest().view?.x).toEqual([1901, 2000]);
});

test("a synthetic run's charts are drawn and labelled as synthetic", async () => {
  open(synthetic, { [file(synthetic, "history-5.csv")]: csv(HISTORY) });
  await chart();
  expect(latest().synthetic).toBe(true);
  expect(main().getByText("Synthetic, not CFD")).toBeTruthy();
  await userEvent.click(main().getByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("Synthetic")).toBeTruthy();
  expect(dialog.getByText("Synthetic, not CFD")).toBeTruthy();
});

test("an unconverged run has its history and no surface charts", async () => {
  open(syntheticUnconverged, { [file(syntheticUnconverged, "history-0.csv")]: csv(HISTORY) });
  await chart();
  expect(main().getByText(/No wall data is recorded for this run/)).toBeTruthy();
  expect(main().queryByRole("button", { name: "Surface Cp" })).toBeNull();
});

test("a failed run has no charts and says why", async () => {
  open(archivedFailed);
  expect(await main().findByText(/No iteration history is recorded for this run/)).toBeTruthy();
  expect(main().getByText(/No wall data is recorded for this run/)).toBeTruthy();
  expect(drawn).toHaveLength(0);
});

test.each<[string, Override, string]>([
  ["damaged", csv(HISTORY.replace(/\n5,[^,]+/, "\n5,nan")), "malformed_evidence"],
  ["modified", failed(409, "evidence_integrity", "Evidence was modified."), "evidence_integrity"],
  ["missing", failed(404, "evidence_unavailable", "Evidence is missing."), "evidence_unavailable"],
])("a %s history is an error and draws nothing", async (_, answer, code) => {
  open(archived5, { [file(archived5, "history-5.csv")]: answer });
  await choose("Residuals");
  expect(await main().findByText(code)).toBeTruthy();
  expect(drawn).toHaveLength(0);
  await choose("Surface Cp");
  await chart();
});

test("wall data of another angle are not drawn", async () => {
  open(archived0, { [file(archived0, "wall-0.csv")]: csv(WALL) });
  await choose("Wall y+");
  expect(await main().findByText("evidence_of_another_angle")).toBeTruthy();
  expect(drawn).toHaveLength(0);
});

test("without an assessment the surface is drawn and nothing is marked", async () => {
  const artifacts = list<Artifact>(archived5.artifacts);
  open(archived5, {
    [archived5.assessment]: failed(500, "internal_error", "An internal error occurred."),
    [archived5.artifacts]: page(artifacts),
  });
  await choose("Surface Cp");
  await chart();
  expect(latest().plot.markers).toEqual([]);
  expect(main().getByText(/its warnings are not marked here/)).toBeTruthy();
});

test("no accessibility violations with a chart, small and expanded", async () => {
  open(archived5);
  await choose("Surface Cp");
  await chart();
  const violations = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } }))
    .violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`);
  expect(await violations()).toEqual([]);
  await userEvent.click(main().getByRole("button", { name: "Expand" }));
  expect(await violations()).toEqual([]);
});
