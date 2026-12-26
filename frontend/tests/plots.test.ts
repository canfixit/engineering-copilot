// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import type { Assessment, Revision } from "../src/api/client";
import { logTick, tick } from "../src/chartjs";
import { parseHistory, parseWall } from "../src/evidence";
import { fitted, historyPlot, wallPlot } from "../src/plots";
import { archived0, archived5, body } from "./api";
import { HISTORY, WALL } from "./csv";

const at5 = body(archived5.assessment) as Assessment;
const at0 = body(archived0.assessment) as Assessment;
const history = parseHistory(HISTORY);
const wall = parseWall(WALL);
const five = { angle_of_attack_deg: 5 } as Revision;

test("residuals share a logarithmic axis, Cl and Cd have one each", () => {
  const residuals = historyPlot("residuals", history, at5);
  expect(residuals.y.log).toBe(true);
  expect(residuals.series.map((s) => s.name)).toEqual(["p", "Ux", "Uy", "k", "omega"]);
  expect(new Set(residuals.series.map((s) => s.dash.join())).size).toBe(5);
  for (const id of ["Cl", "Cd"] as const) {
    const plot = historyPlot(id, history, at5);
    expect(plot.series.map((s) => s.name)).toEqual([id]);
    expect(plot.y.log).toBeUndefined();
    expect(plot.series[0]?.points.map((p) => p.y)).toEqual(history[id]);
  }
});

test("the final window has the recorded length", () => {
  expect(historyPlot("Cl", history, at5).window).toEqual([1901, 2000]);
  expect(historyPlot("Cl", history, null).window).toBeNull();
  const plot = historyPlot("Cl", history, at5);
  const view = fitted(plot, [1901, 2000]);
  expect(view.x).toEqual([1901, 2000]);
  expect(view.y[1] - view.y[0]).toBeLessThan(1e-6);
});

test("zero residuals are reported and never replaced", () => {
  const zero = { ...history, k: history.k.map((v, i) => (i < 3 ? 0 : v)) };
  const plot = historyPlot("residuals", zero, at5);
  expect(plot.notes.join()).toMatch(/^3 recorded values are zero or below/);
  expect(plot.series[3]?.points[0]?.y).toBe(0);
  expect(plot.full.y[0]).toBeGreaterThan(0);
});

test("Cp points upwards for suction, with both surfaces and the recorded peak", () => {
  const plot = wallPlot("Cp", wall, at5, five);
  expect(plot.y).toMatchObject({ reversed: true });
  expect(plot.series.map((s) => s.name)).toEqual(["Upper surface", "Lower surface"]);
  expect(plot.markers).toEqual([{ x: 0.008697037876715, y: -1.7558779622533331, label: "Suction peak, low y+" }]);
  expect(plot.notes.join()).toMatch(/unsuitable for the intended wall-function treatment/);
});

test("y+ has the recorded peak and the assessment's own limit", () => {
  const plot = wallPlot("yPlus", wall, at5, five);
  expect(plot.markers).toMatchObject([{ x: 0.008697037876715, y: 3.36454986166 }]);
  expect(plot.guides).toMatchObject([{ y: 30 }]);
  expect(plot.full.y[0]).toBe(0);
  expect(wallPlot("yPlus", wall, null, five)).toMatchObject({ guides: [], markers: [], notes: [] });
});

test("nothing is marked unless the warning was recorded with its position", () => {
  const wall0 = { ...wall, angles: [0] };
  expect(wallPlot("Cp", wall0, at0, { angle_of_attack_deg: 0 } as Revision)).toMatchObject({ markers: [], notes: [] });
  const without = { ...at5, warnings: [{ code: "suction_peak_low_yplus", message: "Low." }] };
  const plot = wallPlot("Cp", wall, without, five);
  expect(plot.markers).toEqual([]);
  expect(plot.notes.join()).toMatch(/has no position, so it is not marked.*Low\./);
});

test("wall data of another angle are refused", () => {
  const other = { angle_of_attack_deg: 0 } as Revision;
  expect(() => wallPlot("Cp", wall, at5, other)).toThrow(/does not describe this run's angle/);
  expect(() => wallPlot("Cp", { ...wall, angles: [0, 5] }, at5, five)).toThrow();
});

test("neighbouring ticks stay different", () => {
  expect([0.527213641, 0.527213642].map(tick)).toEqual(["0.527213641", "0.527213642"]);
  expect([-1.5, 0.30000000000000004, 2000, 0.00002].map(tick)).toEqual(["−1.5", "0.3", "2000", "2e−5"]);
});

test("the unrounded ends of a logarithmic axis are not labelled", () => {
  const narrow: [number, number] = [9.549925860214359e-4, 1.0471285480508996e-3];
  expect([...narrow, 1e-3, 9.9e-4].map((v) => logTick(v, narrow))).toEqual([null, null, "1e−3", "9.9e−4"]);
  expect([1e-5, 2e-5, 1].map((v) => logTick(v, [1e-5, 1]))).toEqual(["1e−5", null, "1e0"]);
});
