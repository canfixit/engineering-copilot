// SPDX-License-Identifier: Apache-2.0
// Whatever is chosen, refreshed or answered late, only the current answer is in the page.
// Stand-ins take the place of the charts and fields, and use what those are given.
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { loadImage } from "../src/api/client";
import { evidenceOf, type PairProps, type PairRun, useRunFile } from "../src/pair";
import { archived0, archived5, archivedFailed, compared, executed0, executed5, failed, imageOf, later, pairOf, serve, withExecuted } from "./api";
import { address, cells, differences, main, nothingCompared, open, picker } from "./compare";

vi.mock("../src/components/ComparisonCharts", () => ({
  ComparisonCharts: ({ pair }: PairProps) => <p data-testid="chart">{title(pair)}</p>,
}));
vi.mock("../src/components/ComparisonFields", () => ({
  ComparisonFields: ({ pair }: PairProps) => <><Field of={pair.reference} /><Field of={pair.other} /></>,
}));
const title = ({ reference, other, comparison }: PairProps["pair"]) =>
  `${reference.run.id} ${other.run.id} ${comparison.differences.cl.absolute_difference}`;
function Field({ of }: { of: PairRun }) {
  const evidence = evidenceOf(of);
  const figure = evidence.state === "ready" ? evidence.value.figures.find((f) => f.isField) : undefined;
  const image = useRunFile(of, loadImage, figure?.artifact ?? null);
  return image.state === "ready" ? <img alt={`${of.role} ${figure?.artifact.name ?? ""}`} src="data:," /> : null;
}

const FORWARD = pairOf(archived0, archived5);
const REVERSE = pairOf(archived5, archived0);
const swapRuns = () => userEvent.click(main().getByRole("button", { name: "Swap" }));
const chart = () => screen.queryByTestId("chart")?.textContent;
const images = () => [...document.querySelectorAll("main img")].map((i) => i.getAttribute("alt"));
const shown = async () => {
  const table = await differences();
  return [cells(table, /^Cl/)[2], cells(table, /^Cd/)[2], cells(table, /^Cd/)[3]];
};
const PLUS = ["+0.527214+0.5272136415415343", "+0.00283009+0.002830091304489999", "+32.14%+0.32138949947898987"];
const MINUS = ["−0.527214−0.5272136415415343", "−0.00283009−0.002830091304489999", "−24.32%−0.2432208668267081"];

test("swapping asks the API again and shows its answer, charts and images in the new order", async () => {
  const requests = open(address(archived0, archived5));
  expect(await shown()).toEqual(PLUS);
  await waitFor(() => { expect(images()).toEqual([
    "reference baseline/figures/pressure-aoa0.png", "other baseline/figures/pressure-aoa5.png",
  ]); });
  await swapRuns();
  expect(await shown()).toEqual(MINUS);
  expect(window.location.search).toBe(address(archived5, archived0));
  expect(chart()).toBe(`${REVERSE} -0.5272136415415343`);
  await waitFor(() => { expect(images()).toEqual([
    "reference baseline/figures/pressure-aoa5.png", "other baseline/figures/pressure-aoa0.png",
  ]); });
  expect(requests.filter((r) => r.startsWith("POST"))).toEqual([
    `POST /api/v1/comparisons ${FORWARD}`, `POST /api/v1/comparisons ${REVERSE}`,
  ]);
  // Near zero is about the reference, so the reversed Cl does have a relative difference.
  expect(cells(await differences(), /^Cl/)[3]).toBe("−100.0%−0.9999999988610582");
});

test("a swap clears everything before the next answer arrives", async () => {
  const reverse = later();
  open(address(archived0, archived5), { [REVERSE]: reverse.answer });
  await shown();
  await waitFor(() => { expect(images()).toHaveLength(2); });
  act(() => { main().getByRole("button", { name: "Swap" }).click(); });
  expect(nothingCompared()).toBe(true);
  expect(document.body.textContent).not.toMatch(/0\.527|32\.14/);
  await main().findByText(/^Asking the API/);
  await act(async () => { reverse.send(compared(archived5, archived0)); await reverse.answer; });
  expect(await shown()).toEqual(MINUS);
});

test("answers that arrive late, in any order, change nothing", async () => {
  const [forward, reverse, withheld] = [later(), later(), later()];
  open(address(archived0, archived5), {
    [FORWARD]: forward.answer, [REVERSE]: reverse.answer, [pairOf(archivedFailed, archived5)]: withheld.answer,
  });
  await main().findByText(/^Asking the API/);
  await swapRuns();
  await main().findByText(/^Asking the API/);
  await swapRuns();
  await main().findByText(/^Asking the API/);
  await userEvent.selectOptions(picker("Reference run").getByRole("combobox", { name: "Run" }), archivedFailed.run.id);
  await main().findByText(/^Asking the API/);
  await act(async () => { withheld.send(compared(archivedFailed, archived5)); await withheld.answer; });
  expect(await main().findByText("Comparison withheld")).toBeTruthy();
  await act(async () => {
    reverse.send(compared(archived5, archived0));
    forward.send(compared(archived0, archived5));
    await Promise.all([forward.answer, reverse.answer]);
  });
  expect(main().getByText("Comparison withheld")).toBeTruthy();
  expect(nothingCompared()).toBe(true);
});

test("a refresh clears the answer at once, and an error or another answer replaces it", async () => {
  open(address(archived0, archived5));
  await shown();
  const next = later();
  serve({ [FORWARD]: next.answer });
  act(() => { screen.getByRole("button", { name: "Refresh" }).click(); });
  expect(nothingCompared()).toBe(true);
  expect(chart()).toBeUndefined();
  await main().findByText(/^Asking the API/);
  await act(async () => {
    next.send({ error: { code: "internal_error", message: "An internal error occurred.", details: [] } }, 500);
    await next.answer;
  });
  expect(await main().findByText("An internal error occurred.")).toBeTruthy();
  expect(nothingCompared()).toBe(true);

  // A retry clears the error in the same way, and the evidence can have changed since.
  const answer = compared(archived0, archived5);
  const retried = later();
  serve({ [FORWARD]: retried.answer });
  act(() => { main().getByRole("button", { name: "Try again" }).click(); });
  expect(main().queryByRole("alert")).toBeNull();
  await main().findByText(/^Asking the API/);
  await act(async () => {
    retried.send({ ...answer, status: "withheld", differences: null, reasons: ["The evidence has changed."] });
    await retried.answer;
  });
  expect(await main().findByText("The evidence has changed.")).toBeTruthy();
  expect(nothingCompared()).toBe(true);
});

test("an answer to the request before a refresh is not used after it", async () => {
  const [before, after] = [later(), later()];
  open(address(archived0, archived5), { [FORWARD]: before.answer });
  await main().findByText(/^Asking the API/);
  serve({ [FORWARD]: after.answer });
  act(() => { screen.getByRole("button", { name: "Refresh" }).click(); });
  await main().findByText(/^Asking the API/);
  await act(async () => { before.send(compared(archived0, archived5)); await before.answer; });
  expect(nothingCompared()).toBe(true);
  await act(async () => { after.send(compared(archived0, archived5)); await after.answer; });
  expect(await shown()).toEqual(PLUS);
});

test("an image that arrives after a swap is not shown", async () => {
  const slow = later();
  open(address(archived0, archived5), { [imageOf(archived5, "pressure-aoa5.png")]: slow.answer });
  await shown();
  await waitFor(() => { expect(images()).toHaveLength(1); });
  serve({ [REVERSE]: failed(503, "database_unavailable", "The database is busy.") });
  await swapRuns();
  expect(await main().findByText("The database is busy.")).toBeTruthy();
  await act(async () => { slow.sendImage(); await slow.answer; });
  expect(images()).toEqual([]);
});

test("going back in the browser shows the pair of that address, asked for again", async () => {
  const requests = open(address(archived0, archived5));
  await shown();
  await swapRuns();
  expect(await shown()).toEqual(MINUS);
  act(() => { window.history.replaceState(null, "", `/${address(archived0, archived5)}`); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(nothingCompared()).toBe(true);
  expect(await shown()).toEqual(PLUS);
  expect(requests.filter((r) => r.startsWith("POST"))).toHaveLength(3);
});

test("pairs with the same numbers do not share charts", async () => {
  open(address(archived0, archived5), withExecuted);
  await shown();
  const first = chart();
  act(() => { window.history.replaceState(null, "", `/${address(executed0, executed5)}`); window.dispatchEvent(new PopStateEvent("popstate")); });
  expect(chart()).toBeUndefined();
  expect(await shown()).toEqual(PLUS);
  expect(chart()).not.toBe(first);
  expect(images()).toEqual([]);
});
