// SPDX-License-Identifier: Apache-2.0
// Two recorded configurations side by side. It says which values are not the same, and
// nothing about what that means: whether two runs can be compared is the API's decision.
import { at, entriesAt, words } from "./format";

export type Setting = {
  path: string;
  group: string;
  label: string;
  unit: string | undefined;
  /** Undefined where a configuration has no such value. */
  reference: unknown;
  other: unknown;
  same: boolean;
};

// The order they are listed in. A group that is not here comes last, and is still listed.
const GROUPS = [
  "physical", "derived", "boundary_conditions", "mesh", "solver", "conventions", "assumptions", "template",
  "input_sha256",
];
// The API states a unit with each input, but not with what it derives from them.
const UNITS: Record<string, string> = {
  "derived/reference_area": "m^2",
  "derived/velocity_components": "m/s",
  "derived/dynamic_pressure": "Pa",
  "derived/kinematic_dynamic_pressure": "m^2/s^2",
};
// Names from the solver's input, which are not words.
const LITERAL = new Set(["boundary_conditions", "input_sha256"]);

type Leaf = { value: unknown; unit: string | undefined };

/**
 * Every recorded value, by its path. A quantity with its unit, or a list, is one value. The API
 * writes null where nothing was recorded.
 */
function leaves(of: unknown, above = ""): Map<string, Leaf> {
  const found = new Map<string, Leaf>();
  for (const [name, value] of entriesAt(of)) {
    if (value === null) continue;
    const path = above + name;
    const unit = at(value, "unit");
    const isQuantity = typeof unit === "string" && at(value, "value") !== undefined;
    if (typeof value === "object" && !Array.isArray(value) && !isQuantity) {
      for (const [inner, leaf] of leaves(value, `${path}/`)) found.set(inner, leaf);
    } else {
      found.set(path, isQuantity ? { value: at(value, "value"), unit } : { value, unit: UNITS[path] });
    }
  }
  return found;
}

export const readable = (unit: string | undefined) =>
  unit === "deg" ? "°" : unit?.replaceAll("^2", "²").replaceAll("^3", "³");

export function settingsOf(reference: unknown, other: unknown): Setting[] {
  const [first, second] = [leaves(reference), leaves(other)];
  const groupOf = (path: string) => path.split("/")[0] ?? "";
  const rank = (path: string) => (GROUPS.indexOf(groupOf(path)) + GROUPS.length + 1) % (GROUPS.length + 1);
  return [...new Set([...first.keys(), ...second.keys()])]
    .sort((a, b) => rank(a) - rank(b))
    .map((path) => {
      const [a, b] = [first.get(path), second.get(path)];
      const group = groupOf(path);
      const name = path.slice(group.length + 1);
      // A value in another unit is another value. Each side keeps its own unit then.
      const [unit, otherUnit] = [readable(a?.unit), readable(b?.unit)];
      const agreed = !a || !b || unit === otherUnit;
      const stated = (leaf: Leaf | undefined, own: string | undefined) =>
        agreed || !leaf ? leaf?.value : `${String(leaf.value)} ${own ?? ""}`;
      return {
        path,
        group: group === "input_sha256" ? "Input file, SHA-256" : words(group),
        label: LITERAL.has(group) ? name : words(name || group),
        unit: agreed ? unit ?? otherUnit : undefined,
        reference: stated(a, unit),
        other: stated(b, otherUnit),
        same: agreed && JSON.stringify(a?.value) === JSON.stringify(b?.value),
      };
    });
}
