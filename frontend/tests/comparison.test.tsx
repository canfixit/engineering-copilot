// SPDX-License-Identifier: Apache-2.0
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test, vi } from "vitest";

import type { Run } from "../src/api/client";
import { words } from "../src/format";
import {
  archived0,
  archived5,
  archivedFailed,
  compared,
  EVIDENCE_REMOVED,
  executed0,
  executed5,
  failed,
  list,
  page,
  pairOf,
  serve,
  synthetic,
  syntheticFailed,
  syntheticUnconverged,
  withExecuted,
} from "./api";
import { address, cells, differences, items, main, nothingCompared, open, picker, table } from "./compare";

vi.mock("../src/chartjs", () => ({
  draw: () => ({ area: () => null, show: () => {}, overlay: () => {}, destroy: () => {} }),
}));

const FORWARD_CL = [
  "6.00466 × 10^−106.00465653565 × 10^−10",
  "0.5272140.527213642142",
  "+0.527214+0.5272136415415343",
  "Not reported. The reference Cl is zero within 1e-05.",
];
const FORWARD_CD = [
  "0.008805800.00880579891091",
  "0.01163590.0116358902154",
  "+0.00283009+0.002830091304489999",
  "+32.14%+0.32138949947898987",
];

test("two runs of different cases are chosen and compared", async () => {
  const requests = open();
  await userEvent.click(screen.getByRole("button", { name: "Compare" }));
  expect(main().getByText(/Choose a reference run and another run/)).toBeTruthy();
  for (const [name, of] of [["Reference run", archived0], ["Other run", archived5]] as const) {
    await userEvent.selectOptions(await picker(name).findByRole("combobox", { name: "Case" }), of.caseId);
    const option = await picker(name).findByRole("option", { name: new RegExp(of.run.id) });
    expect(option.textContent).toMatch(/^v0\.1\.0\/aoa\d · Archived · Completed · \d°, rev\. \d · /);
    await userEvent.selectOptions(picker(name).getByRole("combobox", { name: "Run" }), of.run.id);
  }
  const result = await differences();
  expect(window.location.search).toBe(address(archived0, archived5));
  expect(cells(result, /^Cl/)).toEqual(FORWARD_CL);
  expect(cells(result, /^Cd/)).toEqual(FORWARD_CD);
  expect(requests.filter((r) => !r.startsWith("GET "))).toEqual([
    `POST /api/v1/comparisons ${pairOf(archived0, archived5)}`,
  ]);
});

test("the runs of the v0.3.0 acceptance are identified as executed, and agree with the archive", async () => {
  open(address(executed0, executed5), withExecuted);
  const result = await differences();
  expect(cells(result, /^Cl/)).toEqual(FORWARD_CL);
  expect(cells(result, /^Cd/)).toEqual(FORWARD_CD);
  const runs = await table(/^Execution, convergence/);
  expect(cells(runs, /^Run ID/)).toEqual([
    "0385b9c6-ed25-456c-9913-fc71b8a28693", "12dac6e5-7d01-4fab-9265-194be9e7381c",
  ]);
  const [first, second] = cells(runs, /^Origin/);
  expect(first).toMatch(/^ExecutedExecution 7ca52e1f-8b3d-482f-a26f-15b2fc453566The installed solver matches/);
  expect(second).toMatch(/^ExecutedExecution bb811afa-76e6-4d55-afb8-f8f196141232The installed solver matches/);
});

test("execution, convergence and validation stay separate for each run", async () => {
  open(address(archived0, archived5));
  await differences();
  const runs = await table(/^Execution, convergence/);
  expect(cells(runs, /^Case/)).toEqual([
    "NACA 0012 at 0 degreesNACA 0012 archived baseline (v0.1.0)",
    "NACA 0012 at 5 degreesNACA 0012 archived baseline (v0.1.0)",
  ]);
  expect(cells(runs, /^Configuration/)[0]).toMatch(/^Revision 2SHA-256 dc304fbe9bc5/);
  expect(cells(runs, /^Execution/)).toEqual([expect.stringContaining("Completed"), expect.stringContaining("Completed")]);
  await waitFor(() => {
    expect(cells(runs, /^Numerical convergence/)).toEqual([
      expect.stringMatching(/Converged.*iteration 563/), expect.stringMatching(/Converged.*iteration 715/),
    ]);
  });
  expect(cells(runs, /^Physical validation/)).toEqual([
    expect.stringContaining("Not validated"), expect.stringContaining("Not validated"),
  ]);
});

test("every check and warning is listed, with the runs a warning applies to", async () => {
  open(address(archived0, archived5));
  const answer = compared(archived0, archived5);
  const checks = await table(/^Every check/);
  expect(checks.getAllByText("Passed")).toHaveLength(9);
  for (const { check } of answer.compatibility)
    expect(checks.getByRole("rowheader", { name: words(check) })).toBeTruthy();
  const near = main().getByText(/23 upper and 25 lower/).closest("li");
  expect(near?.textContent).toContain(`Applies to: other run ${archived5.run.id}`);
  expect(near?.textContent).not.toContain(archived0.run.id);
  const mesh = main().getByText(/^Mesh independence is unverified/).closest("li");
  expect(mesh?.textContent).toContain(`reference run ${archived0.run.id}, other run ${archived5.run.id}`);
  expect(main().getByText("−1.7558779622533331")).toBeTruthy();
});

test("changed configuration values are side by side with their units", async () => {
  open(address(archived0, archived5));
  const changed = await table(/^Values that are not the same/);
  expect(cells(changed, /^Angle of attack/)).toEqual(["0°", "5°"]);
  expect(cells(changed, /^Velocity components/)).toEqual(["(30, 0, 0) m/s", "(29.885840942752367, 2.614672282429745, 0) m/s"]);
  expect(changed.getByRole("row", { name: /^0\/U/ })).toBeTruthy();
  expect(changed.queryByRole("row", { name: /viscosity/ })).toBeNull();
  await userEvent.click(main().getByText(/values that are the same$/));
  const same = await table(/^Values that are the same/);
  expect(cells(same, /^Kinematic viscosity/)).toEqual(["1.5 × 10^−5 m²/s", "1.5 × 10^−5 m²/s"]);
});

test("a value that neither run recorded is not listed as changed", async () => {
  // The archived failure has no input hashes at all, where the other run has twelve.
  open(address(archivedFailed, archived5));
  const changed = await table(/^Values that are not the same/);
  expect(cells(changed, /^farfield/)[0]).toMatch(/without the required freestreamValue/);
  expect(cells(changed, /^0\/U Input file/)).toEqual(["Not recorded", "42642d520ad9…"]);
  for (const row of changed.getAllByRole("row"))
    expect(row.textContent).not.toMatch(/Not recorded.*Not recorded/);
});

test("the differences scroll in a named region that the keyboard reaches", async () => {
  open(address(archived0, archived5));
  await differences();
  const region = main().getByLabelText("Table of differences");
  expect([region.getAttribute("role"), region.tabIndex]).toEqual(["region", 0]);
  expect(within(region).getByText(/^Differences,/, { selector: "caption" })).toBeTruthy();
});

test("the differences point to the warnings", async () => {
  open(address(archived0, archived5));
  await differences();
  const link = main().getByText("6 engineering warnings apply to these runs");
  expect(document.querySelector(link.getAttribute("href") ?? "")?.textContent).toBe("Engineering warnings");
});

test("evidence links open the files of each run", async () => {
  open(address(archived0, archived5));
  await differences();
  const link = await main().findByRole("link", { name: "baseline/data/history-5.csv" });
  expect(link.getAttribute("href")).toBe("/api/v1/artifacts/a3146fdd-74cd-509b-890d-33a6bf90229a/content");
  expect(main().getByRole("link", { name: "baseline/data/history-0.csv" })).toBeTruthy();
});

test("a failed run withholds the comparison, with every reason and no coefficient", async () => {
  // The API leaves these empty. If it ever did not, they still would not be shown.
  const answer = compared(archivedFailed, archived5);
  for (const run of answer.runs) { run.cl = 0.527213642142; run.cd = 0.0116358902154; }
  answer.differences = compared(archived0, archived5).differences;
  open(address(archivedFailed, archived5), { [pairOf(archivedFailed, archived5)]: { status: 200, body: answer } });
  expect(await main().findByText("Comparison withheld")).toBeTruthy();
  expect(answer.reasons).toHaveLength(11);
  expect(items("Reasons for withholding")).toEqual(answer.reasons);
  expect(items("Failed checks")).toEqual([
    "Same boundary conditions",
    "Same mesh files: An input manifest is missing",
    "Only flow direction differs: An input manifest is missing",
  ]);
  const runs = await table(/^Execution, convergence/);
  await waitFor(() => {
    expect(cells(runs, /^Numerical convergence/)).toEqual([
      expect.stringContaining("Not assessable"), expect.stringContaining("Converged"),
    ]);
  });
  expect(cells(runs, /^Execution/)[0]).toMatch(/Failed.*exit code 1.*freestreamValue/);
  expect(await main().findByText("No evidence that a comparison requires is recorded for this run.")).toBeTruthy();
  expect(main().queryByRole("alert")).toBeNull();
  expect(nothingCompared()).toBe(true);
  expect(document.body.textContent).not.toMatch(/0\.5272|0\.01163|0\.0028|32\.1/);
});

test("a withheld comparison begins with a summary, which keeps the states of each run apart", async () => {
  open(address(archivedFailed, archived5));
  expect(await main().findByText("11 reasons, all listed below. 3 of 9 compatibility checks failed.")).toBeTruthy();
  expect(items("State of each run")).toEqual([
    "Reference run Archived Execution: ✕ Failed Numerical convergence: ! Not assessable Physical validation: ! Not validated",
    "Other run Archived Execution: ● Completed Numerical convergence: ✓ Converged Physical validation: ! Not validated",
  ]);
  expect(items("Reasons for withholding")).toEqual(compared(archivedFailed, archived5).reasons);
});

test("the summary says when only the runs, and not their compatibility, are the reason", async () => {
  open(address(archived0, synthetic));
  expect(await main().findByText("1 reason, listed below. All 9 compatibility checks passed.")).toBeTruthy();
  // Converged, and still never compared.
  expect(items("State of each run")[1]).toMatch(/^Other run Synthetic Execution: ● Completed Numerical convergence: ✓ Converged /);
});

test("synthetic runs are marked and never compared", async () => {
  open(address(syntheticUnconverged, synthetic));
  expect(await main().findByText("Comparison withheld")).toBeTruthy();
  expect(items("Reasons for withholding")).toEqual(compared(syntheticUnconverged, synthetic).reasons);
  expect(items("Reasons for withholding").filter((r) => r.endsWith("test data, not CFD"))).toHaveLength(2);
  expect(main().getByText("Synthetic test data, not CFD:").parentElement?.textContent).toMatch(/reference run and other run/);
  expect(nothingCompared()).toBe(true);
});

test("evidence that has gone missing is a reason, not an error", async () => {
  const answer = compared(archived0, synthetic, EVIDENCE_REMOVED);
  open(address(archived0, synthetic), { [pairOf(archived0, synthetic)]: { status: 200, body: answer } });
  expect(await main().findByText("Comparison withheld")).toBeTruthy();
  expect(items("Reasons for withholding").at(-1)).toMatch(/Evidence is missing: .*wall-5\.csv$/);
  expect(main().queryByRole("list", { name: "Failed checks" })).toBeNull();
  expect(main().queryByRole("alert")).toBeNull();
});

test("two converged runs that are not comparable are withheld for that reason alone", async () => {
  // Every supported case has one mesh, so this answer is edited here from a recorded one.
  const answer = compared(archived0, archived5);
  answer.status = "withheld";
  answer.reasons = ["Runs are not comparable: same_mesh_definition failed"];
  for (const check of answer.compatibility) check.passed = check.check !== "same_mesh_definition";
  open(address(archived0, archived5), { [pairOf(archived0, archived5)]: { status: 200, body: answer } });
  expect(await main().findByText("Comparison withheld")).toBeTruthy();
  expect(items("Failed checks")).toEqual(["Same mesh definition"]);
  expect((await table(/^Every check/)).getAllByText("Failed")).toHaveLength(1);
  expect(nothingCompared()).toBe(true);
  expect(document.body.textContent).not.toContain("0.527");
});

test("the same run twice is refused by the API, as an error and not as withheld", async () => {
  const requests = open(address(archived5, archived5));
  const alert = within(await main().findByRole("alert"));
  expect(alert.getByText(/answered with an error, status 422/)).toBeTruthy();
  expect(alert.getByText("Choose two different runs.")).toBeTruthy();
  expect(alert.getByText("same_run")).toBeTruthy();
  expect(main().queryByText("Comparison withheld")).toBeNull();
  expect(nothingCompared()).toBe(true);
  expect(requests).toContain(`POST /api/v1/comparisons ${pairOf(archived5, archived5)}`);
});

test("without an answer there is an error, until a retry succeeds", async () => {
  open(address(archived0, archived5), { [pairOf(archived0, archived5)]: "offline" });
  expect(await main().findByText("The comparison could not be requested.")).toBeTruthy();
  expect(nothingCompared()).toBe(true);
  serve({ [pairOf(archived0, archived5)]: failed(503, "database_unavailable", "The database is busy.") });
  await userEvent.click(main().getByRole("button", { name: "Try again" }));
  expect(await main().findByText(/status 503/)).toBeTruthy();
  serve();
  await userEvent.click(main().getByRole("button", { name: "Try again" }));
  expect(cells(await differences(), /^Cd/)).toEqual(FORWARD_CD);
});

test("a run beyond the first page of a case can be chosen", async () => {
  const [run] = list<Run>(archived5.runs);
  const many = Array.from({ length: 130 }, (_, i) => ({ ...run, id: `run-${i}`, archive_reference: `run ${i}` }));
  const runs = [...many, run];
  open(address(archived0, archived5), {
    [archived5.runs]: page(runs.slice(0, 100), 131),
    [archived5.runs.replace("offset=0", "offset=100")]: page(runs.slice(100), 131),
  });
  expect(await differences()).toBeTruthy();
  const select = await picker("Other run").findByRole("combobox", { name: "Run" });
  expect(within(select).getAllByRole("option")).toHaveLength(132);
  expect((select as HTMLSelectElement).value).toBe(archived5.run.id);
});

test("a run is not compared under a case it does not belong to", async () => {
  const requests = open(address({ ...archived0, caseId: archived5.caseId }, archived5));
  expect(await main().findByText(/Reference run: the chosen case has no run with the ID/)).toBeTruthy();
  expect(requests.some((r) => r.startsWith("POST"))).toBe(false);
});

test("inspecting a run keeps the pair, and choosing another case clears the comparison", async () => {
  open(address(archived0, archived5));
  await differences();
  const [, inspect] = await main().findAllByRole("button", { name: "Inspect this run" });
  if (inspect) await userEvent.click(inspect);
  expect(await main().findByRole("heading", { name: "v0.1.0/aoa5" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Compare" }));
  expect(await differences()).toBeTruthy();
  await userEvent.selectOptions(picker("Other run").getByRole("combobox", { name: "Case" }), syntheticFailed.caseId);
  expect(nothingCompared()).toBe(true);
  expect(main().getByText(/Choose a reference run and another run/)).toBeTruthy();
});

test.each([["compared", archived0], ["withheld", archivedFailed]])(
  "no accessibility violations, %s",
  async (_, reference) => {
    open(address(reference, archived5));
    await screen.findByText("API ready");
    await main().findByText(/^(Compared\.|Comparison withheld)$/);
    await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Asking)/)).toHaveLength(0); });
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
  },
);
