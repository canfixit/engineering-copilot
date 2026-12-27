// SPDX-License-Identifier: Apache-2.0
// What each chart shows. Every value comes from the run's evidence or its assessment.
import type { Assessment, Revision } from "./api/client";
import { ApiError } from "./api/client";
import { type History, RESIDUALS, type Wall } from "./evidence";
import { entriesAt, exact, numberAt, textAt } from "./format";
import { limit, type Range, type View } from "./view";

export type Point = { x: number; y: number };
export type Series = { name: string; colour: string; dash: number[]; points: Point[] };
export type Axis = {
  label: string;
  log?: boolean;
  reversed?: boolean;
  /** A reading takes only what is recorded at its position, and never the nearest point. */
  exactly?: boolean;
};
export type Plot = {
  title: string;
  x: Axis;
  y: Axis;
  series: Series[];
  full: View;
  guides: { y: number; label: string }[];
  markers: { x: number; y: number; label: string }[];
  /** The iterations of the recorded final window, if the history covers them. */
  window: Range | null;
  notes: string[];
};

export const CHARTS = {
  residuals: { label: "Residuals", source: "residual_force_history" },
  Cl: { label: "Cl history", source: "residual_force_history" },
  Cd: { label: "Cd history", source: "residual_force_history" },
  Cp: { label: "Surface Cp", source: "wall_data" },
  yPlus: { label: "Wall y+", source: "wall_data" },
} as const;
export type ChartId = keyof typeof CHARTS;

// Lines also differ in dash, so that no two depend on colour alone.
const STYLE: [string, number[]][] = [
  ["#0a78a6", []], ["#c54918", [8, 4]], ["#26804c", [2, 3]], ["#80549d", [10, 3, 2, 3]], ["#b07a00", [5, 2]],
];
const series = (name: string, i: number, points: Point[]): Series => {
  const [colour, dash] = STYLE[i] ?? ["#17222e", []];
  return { name, colour, dash, points };
};

/** Zero has no place on a logarithmic axis. */
export const drawable = (y: number, axis: Axis) => !axis.log || y > 0;

/** Points with nothing drawable on either side. No line reaches them, so they need a mark. */
export const isolated = (points: Point[], axis: Axis): boolean[] => {
  const drawn = points.map(({ y }) => drawable(y, axis));
  return drawn.map((own, i) => own && !drawn[i - 1] && !drawn[i + 1]);
};

/** The height that holds everything drawn between two x values, or null if nothing is. */
export function fit(of: Pick<Plot, "series" | "y" | "guides" | "markers">, x: Range, padded = true): Range | null {
  let [low, high] = [Infinity, -Infinity];
  const add = ({ x: at, y }: Point) => {
    if (at < x[0] || at > x[1] || !drawable(y, of.y)) return;
    low = Math.min(low, y);
    high = Math.max(high, y);
  };
  for (const s of of.series) s.points.forEach(add);
  of.markers.forEach(add);
  if (low > high) return null;
  if (of.y.log) {
    const pad = Math.max(Math.log10(high / low) * 0.05, 0.02);
    return [low / 10 ** pad, high * 10 ** pad];
  }
  const pad = padded ? (high - low) * 0.05 || Math.abs(high) * 0.01 || 1 : 0;
  return [low - pad, high + pad];
}

function complete(plot: Omit<Plot, "full">, x: Range): Plot {
  const y = fit(plot, x);
  // Only a history of nothing but zeros has no height on a logarithmic axis.
  if (!y) throw new ApiError("nothing_to_draw", "Every value is zero, which a logarithmic scale cannot show.");
  return { ...plot, full: { x, y } };
}

/**
 * The iterations the criteria were applied to, or why they cannot be shown. The last rows of a
 * history are not a final window unless the assessment recorded one, for as many iterations.
 */
function finalWindow(last: number, assessment: Assessment): { range: Range } | { missing: string } {
  if (entriesAt(assessment.final_window).length === 0)
    return { missing: "This run has no assessed final window, so none is offered." };
  const iterations = numberAt(assessment.criteria, "iterations");
  const length = numberAt(assessment.criteria, "window");
  if (iterations === null || length === null)
    return { missing: "The assessment does not say which iterations its final window has, so none is offered." };
  if (last !== iterations)
    return {
      missing: `The file ends at iteration ${exact(last)}, but the criteria were applied to ${exact(iterations)} iterations, so the final window is not offered.`,
    };
  return { range: [iterations - length + 1, iterations] };
}

export function historyPlot(id: "residuals" | "Cl" | "Cd", of: History, assessment: Assessment | null): Plot {
  const first = of.iteration[0] ?? 0;
  const last = of.iteration.at(-1) ?? 1;
  const points = (name: keyof History) =>
    of.iteration.map((x, i) => ({ x, y: of[name][i] ?? NaN }));
  const assessed = assessment && finalWindow(last, assessment);
  const names = id === "residuals" ? RESIDUALS : [id];
  const zeros = id === "residuals" ? RESIDUALS.reduce((n, r) => n + of[r].filter((v) => v <= 0).length, 0) : 0;
  return complete({
    title: { residuals: "Initial residuals", Cl: "Lift coefficient, Cl", Cd: "Drag coefficient, Cd" }[id],
    x: { label: "Iteration" },
    y: id === "residuals" ? { label: "Initial residual, log scale", log: true } : { label: id },
    series: names.map((name, i) => series(name, i, points(name))),
    guides: [],
    markers: [],
    window: assessed && "range" in assessed ? assessed.range : null,
    notes: [
      ...(zeros === 0 ? [] : [
        `${exact(zeros)} recorded ${zeros === 1 ? "value is" : "values are"} zero or below and cannot be drawn on a logarithmic scale.`,
      ]),
      ...(assessed && "missing" in assessed ? [assessed.missing] : []),
    ],
  }, last > first ? [first, last] : [first - 1, last + 1]);
}

const SUCTION_PEAK = "suction_peak_low_yplus";

export function wallPlot(
  id: "Cp" | "yPlus", of: Wall, assessment: Assessment | null, revision: Revision | undefined,
): Plot {
  const angle = revision?.angle_of_attack_deg;
  if (of.angles.length !== 1 || (angle !== undefined && of.angles[0] !== angle))
    throw new ApiError("evidence_of_another_angle", "The file does not describe this run's angle of attack alone.");
  const notes: string[] = [];
  const markers: Plot["markers"] = [];
  const warning = assessment?.warnings.find((w) => textAt(w, "code") === SUCTION_PEAK);
  if (warning !== undefined) {
    const x = numberAt(warning, "values", "x_over_c");
    const y = numberAt(warning, "values", id === "Cp" ? "cp_min" : "yplus");
    if (x !== null && y !== null) markers.push({ x, y, label: "Suction peak, low y+" });
    else notes.push("The recorded suction-peak warning has no position, so it is not marked.");
    notes.push(textAt(warning, "message") ?? "The suction peak has a recorded warning.");
  }
  // The assessment names its own limit: faces_below_30 counts the faces below y+ 30.
  const limits = new Set(entriesAt(assessment?.surface)
    .flatMap(([, side]) => entriesAt(side).map(([name]) => /^faces_below_(\d+)$/.exec(name)?.[1]))
    .filter((value) => value !== undefined));
  const guides = id === "yPlus"
    ? [...limits].map((value) => ({ y: Number(value), label: `y+ ${value}, used by the assessment` })) : [];
  const ends = Object.values(of.sides).flat().map((p) => p.xc);
  const [start, end] = [Math.min(...ends), Math.max(...ends)];
  const margin = (end - start) * 0.02 || 0.02;
  const plot = complete({
    title: id === "Cp" ? "Surface pressure coefficient, Cp" : "Wall y+",
    x: { label: "x/c" },
    y: id === "Cp" ? { label: "Cp, suction upwards", reversed: true } : { label: "y+" },
    series: (["upper", "lower"] as const).map((side, i) =>
      series(`${side === "upper" ? "Upper" : "Lower"} surface`, i,
        of.sides[side].map((p) => ({ x: p.xc, y: p[id] })))),
    guides,
    markers,
    window: null,
    notes,
  }, [start - margin, end + margin]);
  if (id === "yPlus") plot.full.y = [0, Math.max(plot.full.y[1], ...guides.map((g) => g.y * 1.1))];
  return plot;
}

/** A view of part of the x axis, with its height fitted to the visible curves and the markers there. */
export function fitted(plot: Plot, x: Range, hidden: ReadonlySet<string> = new Set()): View {
  const inside = limit(x, plot.full.x);
  const y = fit({ ...plot, series: plot.series.filter((s) => !hidden.has(s.name)) }, inside);
  return { x: inside, y: y ? limit(y, plot.full.y, plot.y.log) : plot.full.y };
}
