// SPDX-License-Identifier: Apache-2.0
// Names for the figures that this repository produces. Any other keeps its file name.
import type { Artifact } from "./api/client";

const KNOWN: [RegExp, string, boolean][] = [
  [/^pressure-/, "Pressure", true],
  [/^speed-/, "Speed", true],
  [/^vectors-/, "Velocity vectors", true],
  [/^convergence/, "Residuals and forces", false],
  [/^surface/, "Surface pressure and y+", false],
  [/^mesh-revised-leading/, "Mesh, leading edge", false],
  [/^mesh-revised-trailing/, "Mesh, trailing edge", false],
];

export type Figure = { artifact: Artifact; label: string; isField: boolean };

/** The run's own figures, with pressure and velocity fields first. */
export function figuresOf(artifacts: Artifact[]): Figure[] {
  const rank = (name: string) => {
    const index = KNOWN.findIndex(([pattern]) => pattern.test(name));
    return index < 0 ? KNOWN.length : index;
  };
  return artifacts
    .filter((a) => a.artifact_type === "figure")
    .map((artifact) => ({ artifact, file: artifact.name.split("/").at(-1) ?? artifact.name }))
    .sort((a, b) => rank(a.file) - rank(b.file))
    .map(({ artifact, file }) => {
      const [, label = file, isField = false] = KNOWN[rank(file)] ?? [];
      return { artifact, label, isField };
    });
}
