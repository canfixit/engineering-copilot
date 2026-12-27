// SPDX-License-Identifier: Apache-2.0
import { renderHook, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { loadImage } from "../src/api/client";
import { evidenceOf, useRunFile } from "../src/pair";
import { archived0, archived5, eligible, executed0, executed5, serve } from "./api";

test("each run of a pair gives its own files only", () => {
  const { reference, other } = eligible(archived0, archived5);
  // A list that also has a file of the other run, which the API would not send.
  if (reference.artifacts.state === "ready" && other.artifacts.state === "ready")
    reference.artifacts.value.unshift(...other.artifacts.value);
  const evidence = evidenceOf(reference);
  expect(evidence).toMatchObject({
    state: "ready",
    value: { history: { artifact: { name: "baseline/data/history-0.csv" } }, wall: { artifact: { name: "baseline/data/wall-0.csv" } } },
  });
  expect(evidence.state === "ready" && evidence.value.figures.filter((f) => f.isField).map((f) => f.artifact.name)).toEqual([
    "baseline/figures/pressure-aoa0.png", "baseline/figures/speed-aoa0.png", "baseline/figures/vectors-aoa0.png",
  ]);
});

test("executed runs have histories and wall data, and no field images", () => {
  const pair = eligible(executed0, executed5);
  const evidence = evidenceOf(pair.other);
  expect(evidence).toMatchObject({ state: "ready", value: { history: { artifact: { name: "assessment/history-5.csv" } } } });
  expect(evidence.state === "ready" && evidence.value.figures.some((f) => f.isField)).toBe(false);
});

test("a list that cannot be read is an error, and not missing evidence", () => {
  const { reference } = eligible(archived0, archived5);
  expect(evidenceOf({ ...reference, artifacts: { state: "loading" } })).toEqual({ state: "loading" });
  expect(evidenceOf({ ...reference, assessment: { state: "loading" } })).toEqual({ state: "loading" });
});

test("a file of the other run is refused without asking for it", async () => {
  const requests = serve();
  const { reference, other } = eligible(archived0, archived5);
  const evidence = evidenceOf(other);
  const image = evidence.state === "ready" ? evidence.value.figures[0]?.artifact ?? null : null;
  const wrong = renderHook(() => useRunFile(reference, loadImage, image));
  expect(wrong.result.current).toMatchObject({ state: "error", error: { code: "foreign_evidence" } });
  expect(requests).toEqual([]);
  const right = renderHook(() => useRunFile(other, loadImage, image));
  await waitFor(() => { expect(right.result.current.state).toBe("ready"); });
});
