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

/** The names of the pressure and velocity fields, in the order they are offered. */
export const FIELDS = KNOWN.filter(([, , isField]) => isField).map(([, label]) => label);

/** Part of a picture, as fractions of its width and height. */
export type Region = { left: number; top: number; right: number; bottom: number };
export type Figure = {
  artifact: Artifact;
  label: string;
  isField: boolean;
  /** True for the published figures that draw 0° and 5° together. */
  bothAngles: boolean;
  /** Where the published field images have their colour scale. */
  legend: Region | null;
};

const ANGLES = "0° and 5°";
// These describe the pictures published with v0.1.0, which never change.
function published(artifact: Artifact, file: string): Pick<Figure, "bothAngles" | "legend"> {
  if (artifact.storage_root !== "baseline") return { bothAngles: false, legend: null };
  const field = /^(pressure|speed|vectors)-/.exec(file)?.[1];
  return {
    bothAngles: file === "convergence.svg" || file === "surface.svg",
    legend: !field ? null
      : field === "vectors" ? { left: 0.935, top: 0.635, right: 1, bottom: 1 }
      : { left: 0.89, top: 0.625, right: 1, bottom: 1 },
  };
}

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
      const facts = published(artifact, file);
      return { artifact, label: facts.bothAngles ? `${label}, ${ANGLES}` : label, isField, ...facts };
    });
}
