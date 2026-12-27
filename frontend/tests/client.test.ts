// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { loadArtifacts, loadAssessment, loadComparison, loadImage, loadReadiness, loadTree } from "../src/api/client";
import { archived0, archived5, archivedFailed, compared, failed, page, pairOf, serve } from "./api";

const signal = new AbortController().signal;
const list = (offset: number) => `/runs/r/artifacts?limit=100&offset=${offset}`;

test("lists are read to the end", async () => {
  const items = Array.from({ length: 130 }, (_, i) => ({ id: i }));
  const requests = serve({
    [list(0)]: page(items.slice(0, 100), 130),
    [list(100)]: page(items.slice(100), 130),
  });
  expect(await loadArtifacts("r", signal)).toHaveLength(130);
  expect(requests).toHaveLength(2);
});

test("a list that ends early is an error, not a shorter list", async () => {
  serve({ [list(0)]: page([{ id: 1 }], 130), [list(1)]: page([], 130) });
  await expect(loadArtifacts("r", signal)).rejects.toMatchObject({ code: "incomplete_list" });
});

test("API errors keep their code and message", async () => {
  serve({ [archived5.assessment]: failed(503, "database_unavailable", "The database is busy.") });
  await expect(loadAssessment(archived5.run.id, signal))
    .rejects.toMatchObject({ code: "database_unavailable", message: "The database is busy." });
});

test("an unassessed run is an answer, an unknown run is an error", async () => {
  serve({
    "/runs/a/assessment": failed(404, "not_assessed", "Not assessed."),
    "/runs/b/assessment": failed(404, "not_found", "Run not found."),
  });
  expect(await loadAssessment("a", signal)).toBeNull();
  await expect(loadAssessment("b", signal)).rejects.toMatchObject({ code: "not_found" });
});

test("no network, a failing proxy and a foreign page are all recognised", async () => {
  serve({ "*": "offline" });
  await expect(loadTree("", signal)).rejects.toMatchObject({ code: "api_unreachable" });
  serve({ "*": new Response("<html>Bad gateway</html>", { status: 502 }) });
  await expect(loadTree("", signal)).rejects.toMatchObject({ code: "api_unreachable" });
  serve({ "*": new Response("<html>Hello</html>") });
  await expect(loadTree("", signal)).rejects.toMatchObject({ code: "unexpected_response" });
});

test("only an image is accepted as a figure", async () => {
  serve({ "/artifacts/x/content": { status: 200, body: {} } });
  await expect(loadImage("x", signal)).rejects.toMatchObject({ code: "unexpected_response" });
});

test("readiness explains itself with status 503", async () => {
  const body = { status: "not_ready", checks: { database: true, evidence: false } };
  serve({ "/health/ready": { status: 503, body } });
  expect(await loadReadiness("", signal)).toEqual(body);
});

test("a comparison is asked for once, with the reference first, and arrives complete", async () => {
  const requests = serve();
  const answer = await loadComparison(pairOf(archived0, archived5), signal);
  expect(requests).toEqual([`POST /api/v1/comparisons ${archived0.run.id} ${archived5.run.id}`]);
  expect(answer.status).toBe("compared");
  expect(answer.differences?.cl.absolute_difference).toBe(0.5272136415415343);
  expect(answer.differences?.cd.relative_difference).toBe(0.32138949947898987);
});

test("a withheld comparison is an answer, and a refused one is an error with its status", async () => {
  serve();
  expect((await loadComparison(pairOf(archivedFailed, archived5), signal)).status).toBe("withheld");
  await expect(loadComparison(pairOf(archived5, archived5), signal))
    .rejects.toMatchObject({ code: "same_run", status: 422, message: "Choose two different runs." });
  serve({ "*": "offline" });
  await expect(loadComparison(pairOf(archived0, archived5), signal))
    .rejects.toMatchObject({ code: "api_unreachable", status: null });
});

test("an answer about other runs, in the other order or without its differences is not accepted", async () => {
  const pair = pairOf(archived0, archived5);
  const right = compared(archived0, archived5);
  for (const wrong of [
    compared(archived5, archived0),
    { ...right, differences: null },
    { ...right, status: "maybe" },
    { ...right, reasons: undefined },
  ]) {
    serve({ [pair]: { status: 200, body: wrong } });
    await expect(loadComparison(pair, signal)).rejects.toMatchObject({ code: "unexpected_response" });
  }
});
