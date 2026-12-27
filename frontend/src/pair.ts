// SPDX-License-Identifier: Apache-2.0
// What the comparison hands to its charts and fields: two runs in order, each with its own
// evidence only. Nothing here decides whether two runs can be compared. The API does.
import { ApiError, type Artifact, type Comparison } from "./api/client";
import type { RunView } from "./components/App";
import { type Source, sourceOf } from "./evidence";
import { type Figure, figuresOf } from "./figures";
import { type Loader, type Resource, useResource } from "./useResource";

export type Compared = Comparison & { status: "compared"; differences: NonNullable<Comparison["differences"]> };
export const isCompared = (of: Comparison): of is Compared => of.status === "compared" && of.differences !== null;

export type PairRun = RunView & { role: "reference" | "other" };

/** Exists only while the API's current answer about these runs, in this order, is "compared". */
export type EligiblePair = {
  /** Differs for every pair, order and refresh. */
  request: string;
  reference: PairRun;
  other: PairRun;
  comparison: Compared;
};
export type PairProps = { pair: EligiblePair };

export type RunEvidence = {
  history: Source;
  wall: Source;
  /** All recorded figures, fields first. One can be unavailable, with a reason. */
  figures: Figure[];
};

/** One run's own files. A record that names another run is left out. */
export function evidenceOf({ run, artifacts, assessment }: PairRun): Resource<RunEvidence> {
  if (artifacts.state !== "ready") return artifacts;
  // The assessment says which file was assessed. If it cannot be read, one file is still clear.
  if (assessment.state === "loading") return { state: "loading" };
  const assessed = assessment.state === "ready" ? assessment.value : null;
  const own = artifacts.value.filter((a) => a.run_id === run.id);
  return {
    state: "ready",
    value: {
      history: sourceOf(own, "residual_force_history", assessed),
      wall: sourceOf(own, "wall_data", assessed),
      figures: figuresOf(own),
    },
  };
}

/** Read one file of one run, with `loadHistory`, `loadWall` or `loadImage`. */
export function useRunFile<T>(of: PairRun, load: Loader<T>, artifact: Artifact | null): Resource<T> {
  const own = artifact?.run_id === of.run.id;
  const file = useResource(load, artifact && own ? artifact.id : null);
  if (artifact && !own)
    return { state: "error", error: new ApiError("foreign_evidence", "This file belongs to another run.") };
  return file;
}
