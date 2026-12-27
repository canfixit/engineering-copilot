// SPDX-License-Identifier: Apache-2.0
// Two runs in one chart. Expected values are copied from the files by hand.
import { expect, test } from "vitest";

import type { Assessment } from "../src/api/client";
import { parseHistory, parseWall } from "../src/evidence";
import { overlay } from "../src/overlay";
import { historyPlot, type Plot, wallPlot } from "../src/plots";
import { archived0, archived5, body } from "./api";
import { HISTORY, HISTORY_0, WALL, WALL_0 } from "./csv";

const of = {
  0: { assessment: body(archived0.assessment) as Assessment, history: HISTORY_0, wall: WALL_0 },
  5: { assessment: body(archived5.assessment) as Assessment, history: HISTORY, wall: WALL },
};
type Angle = keyof typeof of;
const history = (id: "Cl" | "Cd", angle: Angle, text = of[angle].history) =>
  historyPlot(id, parseHistory(text), of[angle].assessment);
const wall = (id: "Cp" | "yPlus", angle: Angle) =>
  wallPlot(id, parseWall(of[angle].wall), of[angle].assessment, undefined);
const both = (reference: Plot, other: Plot, names = ["Reference, 0°", "Other, 5°"]) =>
  overlay({ name: names[0] ?? "", plot: reference }, { name: names[1] ?? "", plot: other });
const at = (plot: Plot, name: string, x: number) =>
  plot.series.find((s) => s.name === name)?.points.find((p) => p.x === x)?.y;

test("the histories of both runs keep their own values, in one chart for each coefficient", () => {
  const cl = both(history("Cl", 0), history("Cl", 5));
  expect(cl.series.map((s) => s.name)).toEqual(["Reference, 0°", "Other, 5°"]);
  expect(at(cl, "Reference, 0°", 1)).toBe(-0.00112844516915);
  expect(at(cl, "Reference, 0°", 2000)).toBe(6.00465653565e-10);
  expect(at(cl, "Other, 5°", 1)).toBe(8.78276683065);
  expect(at(cl, "Other, 5°", 2000)).toBe(0.527213642142);
  const cd = both(history("Cd", 0), history("Cd", 5));
  expect(at(cd, "Reference, 0°", 500)).toBe(0.00880591791057);
  expect(at(cd, "Other, 5°", 500)).toBe(0.0118219612124);
});

test("both surfaces of both runs keep their own values", () => {
  const cp = both(wall("Cp", 0), wall("Cp", 5));
  expect(cp.series.map((s) => s.name)).toEqual([
    "Reference, 0°, upper surface", "Reference, 0°, lower surface",
    "Other, 5°, upper surface", "Other, 5°, lower surface",
  ]);
  const values = (plot: Plot) => plot.series.map((s) => at(plot, s.name, 0.0002409308193033));
  expect(values(cp)).toEqual([0.9591239860399999, 0.9591239864866666, -0.5395974864511112, 0.3092624874733333]);
  expect(values(both(wall("yPlus", 0), wall("yPlus", 5))))
    .toEqual([2.09540764986, 2.09540794582, 2.78523942923, 2.74338502143]);
});

test("both runs share the axes, which hold everything either of them recorded", () => {
  const cl = both(history("Cl", 0), history("Cl", 5));
  expect(cl.full.x).toEqual([1, 2000]);
  // Both are of 5°: iteration 4 has -5.28 and the first 8.78.
  expect(cl.full.y[0]).toBeLessThan(-5.28);
  expect(cl.full.y[1]).toBeGreaterThan(8.78276683065);
  const cp = both(wall("Cp", 0), wall("Cp", 5));
  expect(cp.y).toMatchObject({ label: "Cp, suction upwards", reversed: true });
  expect(cp.full.y[0]).toBeLessThan(-1.7558779622533331);
  expect(cp.full.y[1]).toBeGreaterThan(0.9999779665199999);
  const swapped = both(wall("Cp", 5), wall("Cp", 0), ["Reference, 5°", "Other, 0°"]);
  expect(swapped.full).toEqual(cp.full);
  expect(both(wall("yPlus", 0), wall("yPlus", 5)).full.y[0]).toBe(0);
});

test("no two curves share a colour or a dash, and a run keeps its colours in every chart", () => {
  // At 0° both surfaces lie on one line, so a shared colour would hide one of them.
  const cp = both(wall("Cp", 0), wall("Cp", 5));
  expect(new Set(cp.series.map((s) => s.colour)).size).toBe(4);
  expect(new Set(cp.series.map((s) => s.dash.join())).size).toBe(4);
  const cl = both(history("Cl", 0), history("Cl", 5));
  expect(cl.series.map((s) => s.colour)).toEqual([cp.series[0]?.colour, cp.series[2]?.colour]);
  expect(new Set(cl.series.map((s) => s.dash.join())).size).toBe(2);
});

test("a warning is marked and written for the run that has it", () => {
  const cp = both(wall("Cp", 0), wall("Cp", 5));
  expect(cp.markers).toEqual([
    { x: 0.008697037876715, y: -1.7558779622533331, label: "Other, 5°: suction peak, low y+" },
  ]);
  expect(cp.notes).toEqual([expect.stringMatching(/^Other, 5°: Near-wall resolution at the suction peak is unsuitable/)]);
  const swapped = both(wall("Cp", 5), wall("Cp", 0), ["Reference, 5°", "Other, 0°"]);
  expect(swapped.markers.map((m) => m.label)).toEqual(["Reference, 5°: suction peak, low y+"]);
  expect(swapped.notes.join()).toMatch(/^Reference, 5°: /);
});

test("the limit of both assessments is drawn once, and one that differs names its run", () => {
  const [zero, five] = [wall("yPlus", 0), wall("yPlus", 5)];
  expect(both(zero, five).guides).toEqual([{ y: 30, label: "y+ 30, used by the assessment" }]);
  expect(both({ ...zero, guides: [] }, five).guides)
    .toEqual([{ y: 30, label: "Other, 5°: y+ 30, used by the assessment" }]);
});

test("a final window is offered only if both runs were assessed over the same iterations", () => {
  const [zero, five] = [history("Cl", 0), history("Cl", 5)];
  expect(both(zero, five)).toMatchObject({ window: [1901, 2000], notes: [] });
  const differ = both({ ...zero, window: [1801, 2000] }, five);
  expect(differ.window).toBeNull();
  expect(differ.notes.join()).toMatch(/final windows.*1,801 to 2,000.*1,901 to 2,000.*none is offered/);
  const short = both(zero, history("Cl", 5, HISTORY.split("\n").slice(0, 1951).join("\n")));
  expect(short.window).toBeNull();
  expect(short.notes).toEqual([expect.stringMatching(/^Other, 5°: The file ends at iteration 1,950/)]);
  expect(short.full.x).toEqual([1, 2000]);
});
