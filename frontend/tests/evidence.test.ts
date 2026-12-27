// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { type Artifact, type Assessment, loadCsv } from "../src/api/client";
import { parseHistory, parseWall, sourceOf } from "../src/evidence";
import { archived0, archived5, body, failed, list, serve } from "./api";
import { HISTORY, WALL } from "./csv";

const expectMalformed = (read: () => unknown, message: RegExp) => {
  expect(read).toThrow(expect.objectContaining({ code: "malformed_evidence", message: expect.stringMatching(message) as string }));
};

test("a history is read exactly", () => {
  const history = parseHistory(HISTORY);
  expect(history.iteration).toHaveLength(2000);
  expect(history.p[0]).toBe(1);
  expect(history.Cl.at(-1)).toBe(0.527213642142);
  expect(parseHistory(HISTORY.replaceAll("\n", "\r\n"))).toEqual(history);
});

test.each([
  ["an empty file", "", /column “iteration”/],
  ["a missing column", HISTORY.replace(",Cl,", ",lift,"), /column “Cl”/],
  ["a repeated column", HISTORY.replace(",Ux,", ",p,"), /column “p”/],
  ["no rows", `${HISTORY.split("\n")[0] ?? ""}\n`, /no rows/],
  ["a truncated line", HISTORY.slice(0, -40), /Line 2001 has/],
  ["text for a number", HISTORY.replace("\n5,", "\n5x,"), /Line 6, column “iteration”/],
  ["NaN", HISTORY.replace(/\n5,[^,]+/, "\n5,nan"), /Line 6, column “p”/],
  ["an empty value", HISTORY.replace(/\n5,[^,]+/, "\n5,"), /Line 6, column “p”/],
  ["a repeated iteration", HISTORY.replace("\n5,", "\n4,"), /Line 6 has iteration 4 instead of 5/],
  ["a missing iteration", HISTORY.replace(/\n1946,.*/, ""), /Line 1947 has iteration 1947 instead of 1946/],
  ["a missing start", HISTORY.replace(/\n1,.*/, ""), /Line 2 has iteration 2 instead of 1/],
  ["a fractional iteration", HISTORY.replace("\n5,", "\n5.5,"), /Line 6 has iteration 5.5 instead of 5/],
])("a history with %s is refused completely", (_, text, message) => {
  expectMalformed(() => parseHistory(text), message);
});

test("wall data are split into surfaces and sorted along the chord", () => {
  const [head = "", ...rows] = WALL.trim().split("\n");
  const wall = parseWall([head, ...rows.reverse()].join("\n"));
  expect(wall.angles).toEqual([5]);
  expect(wall.sides).toEqual(parseWall(WALL).sides);
  expect(wall.sides.upper.map((p) => p.xc)).toEqual(wall.sides.upper.map((p) => p.xc).sort((a, b) => a - b));
});

test("wall data without one of the surfaces are refused", () => {
  expectMalformed(() => parseWall(WALL.replaceAll("upper", "lower")), /no rows for the upper surface/);
  expectMalformed(() => parseWall(WALL.replace("upper", "middle")), /no known surface/);
});

test("the file linked to the assessment is used, and none is guessed", () => {
  const artifacts = list<Artifact>(archived5.artifacts);
  const assessment = body(archived5.assessment) as Assessment;
  const other = list<Artifact>(archived0.artifacts);
  const source = sourceOf([...other, ...artifacts], "wall_data", assessment);
  expect("artifact" in source && source.artifact.name).toBe("baseline/data/wall-5.csv");
  expect(sourceOf([...other, ...artifacts], "wall_data", null)).toHaveProperty("missing");
  expect(sourceOf([], "wall_data", assessment)).toEqual({ missing: "No wall data is recorded for this run." });
  const gone = artifacts.map((a) => ({ ...a, availability: "unavailable" as const, unavailable_reason: "Lost." }));
  expect(sourceOf(gone, "wall_data", assessment)).toEqual({ missing: "The wall data of this run is unavailable. Lost." });
});

test("a file that is not CSV, or fails its check, is an error", async () => {
  const signal = new AbortController().signal;
  serve({ "/artifacts/x/content": { status: 200, body: {} }, "/artifacts/y/content": failed(409, "evidence_integrity", "Modified.") });
  await expect(loadCsv("x", signal)).rejects.toMatchObject({ code: "unexpected_response" });
  await expect(loadCsv("y", signal)).rejects.toMatchObject({ code: "evidence_integrity" });
});
