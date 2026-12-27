// SPDX-License-Identifier: Apache-2.0
import { fireEvent, render, screen, within } from "@testing-library/react";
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
