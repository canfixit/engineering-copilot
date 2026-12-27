// SPDX-License-Identifier: Apache-2.0
// The chart library itself, on a canvas that records what is painted. jsdom has none.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { type Drawing, draw } from "../src/chartjs";
import { type History, parseHistory } from "../src/evidence";
import { overlay } from "../src/overlay";
import { historyPlot, type Plot } from "../src/plots";

type Mark = { colour: string; x: number; y: number };
let dots: Mark[] = [];
let lines: { colour: string; from: [number, number]; to: [number, number] }[] = [];
let texts: { text: string; x: number; y: number }[] = [];
let drawing: Drawing | undefined;

function recorder(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  let path: { arcs: [number, number][]; segments: [[number, number], [number, number]][]; at: [number, number] | null };
  const begin = () => { path = { arcs: [], segments: [], at: null }; };
  begin();
  const own: Record<string, unknown> = {
    canvas,
    beginPath: begin,
    clearRect: () => { dots = []; lines = []; texts = []; }, // Each frame begins with this.
    measureText: (text: string) => ({ width: text.length * 6 }),
    fillText: (text: string, x: number, y: number) => { texts.push({ text, x, y }); },
    moveTo: (x: number, y: number) => { path.at = [x, y]; },
    lineTo: (x: number, y: number) => {
      if (path.at) path.segments.push([path.at, [x, y]]);
      path.at = [x, y];
    },
    arc: (x: number, y: number) => { path.arcs.push([x, y]); },
    fill: () => { dots.push(...path.arcs.map(([x, y]) => ({ colour: String(own.fillStyle), x, y }))); },
    stroke: () => {
      lines.push(...path.segments.map(([from, to]) => ({ colour: String(own.strokeStyle), from, to })));
    },
  };
  return new Proxy(own, {
    get: (target, name: string) => name in target ? target[name] : () => undefined,
  }) as never;
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 400));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return recorder(this);
  });
});
afterEach(() => { drawing?.destroy(); document.body.replaceChildren(); });

function paint(plot: Plot, hidden: string[] = []) {
  const frame = document.body.appendChild(document.createElement("div"));
  drawing = draw(frame.appendChild(document.createElement("canvas")), plot, false);
  drawing.show(plot.full, new Set(hidden));
  const colour = (name: string) => plot.series.find((s) => s.name === name)?.colour ?? "none";
  return {
    area: drawing.area() ?? { left: 0, top: 0, right: 0, bottom: 0 },
    dots: (name: string) => dots.filter((d) => d.colour === colour(name)),
    lines: (name: string) => lines.filter((l) => l.colour === colour(name)),
  };
}
function historyOf(k: number[]): History {
  const rows = k.map((value, i) => `${i + 1},1e-8,1e-8,1e-8,${value},1e-8,0.5,0.01`);
  return parseHistory(["iteration,p,Ux,Uy,k,omega,Cl,Cd", ...rows].join("\n"));
}

test("a positive residual between zeros has a mark, and no line crosses the zeros", () => {
  const plot = historyPlot("residuals", historyOf([0, 1e-2, 0]), null);
  const { area, dots, lines } = paint(plot);
  expect(plot.notes.join()).toMatch(/^2 recorded values are zero or below/);
  expect(dots("k")).toHaveLength(1);
  expect(dots("k")[0]?.x).toBeCloseTo((area.left + area.right) / 2, 0);
  expect(dots("k")[0]?.y).toBeLessThan(area.top + (area.bottom - area.top) * 0.1);
  expect(lines("k")).toEqual([]);
  expect(lines("p").length).toBeGreaterThan(0);
  expect(dots("p")).toEqual([]);
});

test("the first and last samples have a mark if their neighbours cannot be drawn", () => {
  const { area, dots, lines } = paint(historyPlot("residuals", historyOf([1e-2, 0, 1e-3, 1e-3, 0, 1e-2]), null));
  expect(dots("k").map((d) => Math.round(d.x))).toEqual([Math.round(area.left), Math.round(area.right)]);
  expect(lines("k")).toHaveLength(1);
});

test("a history of one iteration has a mark on a linear axis", () => {
  const { area, dots } = paint(historyPlot("Cl", historyOf([0]), null));
  expect(dots("Cl")).toHaveLength(1);
  expect(dots("Cl")[0]?.x).toBeCloseTo((area.left + area.right) / 2, 0);
});

test("a hidden curve has neither lines nor marks", () => {
  const { dots, lines } = paint(historyPlot("residuals", historyOf([0, 1e-2, 0]), null), ["k", "p"]);
  expect([dots("k"), lines("k"), dots("p"), lines("p")]).toEqual([[], [], [], []]);
  expect(lines("omega").length).toBeGreaterThan(0);
});

test("where two runs coincide, the dashed curve is painted over the solid one", () => {
  const plot = historyPlot("Cl", historyOf([1e-8, 1e-8, 1e-8]), null);
  const both = overlay({ name: "Reference", plot }, { name: "Other", plot });
  const { lines: of } = paint(both);
  // A solid line begins with one of no length.
  const segments = (name: string) => of(name).filter((l) => l.from[0] !== l.to[0]).map((l) => [l.from, l.to]);
  expect(segments("Reference")).toHaveLength(2);
  expect(segments("Other")).toEqual(segments("Reference"));
  const [solid, dashed] = both.series.map((s) => lines.findLastIndex((l) => l.colour === s.colour));
  expect(both.series.map((s) => s.dash.length > 0)).toEqual([false, true]);
  expect(solid).toBeGreaterThanOrEqual(0);
  expect(dashed).toBeGreaterThan(solid ?? NaN);
});

test("two warnings at the same place have labels that do not cover each other", () => {
  // As for the archived run at 5° and the executed one, which have the same suction peak.
  const plot = { ...historyPlot("Cl", historyOf([1, 1, 1]), null), markers: [{ x: 2, y: 0.5, label: "Suction peak" }] };
  paint(overlay({ name: "Reference, 5°", plot }, { name: "Other, 5°", plot }));
  const labels = texts.filter((t) => t.text.endsWith("suction peak"));
  expect(labels.map((t) => t.text)).toEqual(["Reference, 5°: suction peak", "Other, 5°: suction peak"]);
  expect(Math.abs((labels[0]?.y ?? NaN) - (labels[1]?.y ?? NaN))).toBeGreaterThanOrEqual(14);
});
