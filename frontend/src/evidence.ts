// SPDX-License-Identifier: Apache-2.0
// Reads the CSV evidence behind the charts. A file is used completely or not at all:
// skipping a damaged row would draw a history that was never recorded.
import { ApiError, type Artifact, type Assessment, loadCsv } from "./api/client";

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
export const RESIDUALS = ["p", "Ux", "Uy", "k", "omega"] as const;
export type History = Record<"iteration" | (typeof RESIDUALS)[number] | "Cl" | "Cd", number[]>;
export type Side = "upper" | "lower";
export type Wall = { angles: number[]; sides: Record<Side, { xc: number; Cp: number; yPlus: number }[]> };

const malformed = (message: string) =>
  new ApiError("malformed_evidence", `The file cannot be drawn. ${message}`);

/** The named columns as text. Other columns are allowed and ignored. */
function columns<K extends string>(text: string, names: readonly K[]): Record<K, string[]> {
  const [head = "", ...lines] = text.replace(/\r?\n$/, "").split(/\r?\n/);
  const header = head.split(",");
  for (const name of names)
    if (header.filter((h) => h === name).length !== 1)
      throw malformed(`It needs exactly one column “${name}”.`);
  if (lines.length === 0) throw malformed("It has no rows.");
  const rows = lines.map((line, i) => {
    const cells = line.split(",");
    if (cells.length !== header.length)
      throw malformed(`Line ${i + 2} has ${cells.length} values instead of ${header.length}.`);
    return cells;
  });
  const column = (name: K) => rows.map((cells) => cells[header.indexOf(name)] ?? "");
  return Object.fromEntries(names.map((name) => [name, column(name)])) as Record<K, string[]>;
}

function numbers(cells: string[], name: string): number[] {
  return cells.map((cell, i) => {
    const value = NUMBER.test(cell) ? Number(cell) : NaN;
    if (!Number.isFinite(value)) throw malformed(`Line ${i + 2}, column “${name}”, is not a finite number.`);
    return value;
  });
}

const HISTORY = ["iteration", ...RESIDUALS, "Cl", "Cd"] as const;
export function parseHistory(text: string): History {
  const cells = columns(text, HISTORY);
  const history = Object.fromEntries(HISTORY.map((n) => [n, numbers(cells[n], n)])) as History;
  // The solver's history counts 1, 2, 3. A line across a gap would claim what was not recorded.
  history.iteration.forEach((value, i) => {
    if (value !== i + 1) throw malformed(`Line ${i + 2} has iteration ${value} instead of ${i + 1}.`);
  });
  return history;
}

export function parseWall(text: string): Wall {
  const cells = columns(text, ["angle", "side", "xc", "Cp", "yPlus"]);
  const [xc, Cp, yPlus] = [numbers(cells.xc, "xc"), numbers(cells.Cp, "Cp"), numbers(cells.yPlus, "yPlus")];
  const wall: Wall = { angles: [...new Set(numbers(cells.angle, "angle"))], sides: { upper: [], lower: [] } };
  cells.side.forEach((side, i) => {
    if (side !== "upper" && side !== "lower") throw malformed(`Line ${i + 2} names no known surface.`);
    wall.sides[side].push({ xc: xc[i] ?? NaN, Cp: Cp[i] ?? NaN, yPlus: yPlus[i] ?? NaN });
  });
  for (const [side, points] of Object.entries(wall.sides)) {
    if (points.length === 0) throw malformed(`It has no rows for the ${side} surface.`);
    points.sort((a, b) => a.xc - b.xc);
  }
  return wall;
}

export const loadHistory = async (id: string, signal: AbortSignal) => parseHistory(await loadCsv(id, signal));
export const loadWall = async (id: string, signal: AbortSignal) => parseWall(await loadCsv(id, signal));

export type Source = { artifact: Artifact } | { missing: string };

/** The run's own file of one kind, or why there is none. It never guesses between several. */
export function sourceOf(
  artifacts: Artifact[],
  type: "residual_force_history" | "wall_data",
  assessment: Assessment | null,
): Source {
  const what = type === "wall_data" ? "wall data" : "iteration history";
  const found = artifacts.filter((a) => a.artifact_type === type);
  const available = found.filter((a) => a.availability === "available");
  const linked = available.filter((a) => assessment !== null && a.assessment_id === assessment.id);
  const [artifact, another] = linked.length > 0 ? linked : available;
  if (artifact && another)
    return { missing: `This run has several files with ${what}, and nothing says which one applies.` };
  if (artifact) return { artifact };
  const reason = found[0]?.unavailable_reason;
  return {
    missing: found.length > 0
      ? `The ${what} of this run is unavailable.${reason ? ` ${reason}` : ""}`
      : `No ${what} is recorded for this run.`,
  };
}
