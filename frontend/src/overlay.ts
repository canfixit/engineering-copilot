// SPDX-License-Identifier: Apache-2.0
// Two charts of the same quantity, one of each run, as one. No value is added or changed.
import { exact } from "./format";
import type { Plot, Series } from "./plots";
import type { Range } from "./view";

/** `name` says which run it is, and is part of everything that is written about it. */
export type Part = { name: string; plot: Plot };

// Blue is the reference and orange the other run. The dash alone identifies each curve too. The
// second is darker, because both surfaces of a symmetric flow lie on the same line.
const STYLE: [colour: string, dash: number[]][][] = [
  [["#0a78a6", []], ["#003f9e", [2, 4]]],
  [["#c54918", [9, 4]], ["#7a2300", [9, 3, 2, 3]]],
];

const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const around = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
const same = (a: Range, b: Range) => a[0] === b[0] && a[1] === b[1];
const iterations = ([from, to]: Range) => `${exact(from)} to ${exact(to)}`;

export function overlay(reference: Part, other: Part): Plot {
  const parts = [reference, other];
  const [a, b] = [reference.plot, other.plot];
  const limits = parts.flatMap(({ name, plot }) => plot.guides.map((guide) => ({ name, guide })));
  const shared = (y: number) => parts.every(({ plot }) => plot.guides.some((g) => g.y === y));
  const agreed = a.window && b.window && same(a.window, b.window);
  return {
    title: a.title,
    x: { ...a.x, exactly: a.x.label === "Iteration" },
    y: a.y,
    series: parts.flatMap(({ name, plot }, i) => plot.series.map((s, n): Series => {
      const [colour, dash] = STYLE[i]?.[n] ?? [s.colour, s.dash];
      return { name: plot.series.length === 1 ? name : `${name}, ${lower(s.name)}`, colour, dash, points: s.points };
    })),
    lastOnTop: true,
    full: { x: around(a.full.x, b.full.x), y: around(a.full.y, b.full.y) },
    guides: limits
      .filter(({ guide }, i) => limits.findIndex((l) => l.guide.y === guide.y) === i)
      .map(({ name, guide }) => shared(guide.y) ? guide : { ...guide, label: `${name}: ${guide.label}` }),
    markers: parts.flatMap(({ name, plot }) =>
      plot.markers.map((m) => ({ ...m, label: `${name}: ${lower(m.label)}` }))),
    window: agreed ? a.window : null,
    notes: [
      ...parts.flatMap(({ name, plot }) => plot.notes.map((note) => `${name}: ${note}`)),
      ...(a.window && b.window && !agreed ? [
        `The final windows of the runs differ, iterations ${iterations(a.window)} and ${iterations(b.window)}, so none is offered.`,
      ] : []),
    ],
  };
}
