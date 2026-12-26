// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { loadArtifacts, loadAssessment, loadImage, loadReadiness, loadTree } from "../src/api/client";
import { archived5, failed, page, serve } from "./api";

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
