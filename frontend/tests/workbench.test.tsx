// SPDX-License-Identifier: Apache-2.0
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, expect, test, vi } from "vitest";

import type { Artifact, Assessment } from "../src/api/client";
import { App } from "../src/components/App";
import {
  archived0,
  archived5,
  archivedFailed,
  body,
  failed,
  imageOf,
  list,
  type Override,
  page,
  serve,
  synthetic,
  syntheticFailed,
  syntheticUnconverged,
} from "./api";
import { csv, HISTORY } from "./csv";

// jsdom has no canvas. The charts have their own tests.
vi.mock("../src/chartjs", () => ({
  draw: () => ({ area: () => null, show: () => {}, overlay: () => {}, destroy: () => {} }),
}));
afterEach(() => { vi.useRealTimers(); });

function open(search = "", overrides: Record<string, Override> = {}) {
  window.history.replaceState(null, "", `/${search}`);
  const requests = serve(overrides);
  render(<App />);
  return requests;
}
const main = () => within(screen.getByRole("main"));
const side = () => within(screen.getByRole("complementary"));
const state = async (name: string) => within(await main().findByRole("group", { name }));
const tab = async (name: string) => {
  await userEvent.click(screen.getByRole("tab", { name }));
  return within(screen.getByRole("tabpanel"));
};

test("the explorer lists every project, case and run, and opens a run", async () => {
  const requests = open();
  expect(main().getByText(/Select a run in the explorer/)).toBeTruthy();
  const tree = within(screen.getByRole("navigation"));
  const run = await tree.findByRole("button", { name: /v0\.1\.0\/aoa5/ });
  expect(within(run).getByText("Archived")).toBeTruthy();
  expect(await tree.findAllByText("Synthetic")).toHaveLength(3);
  await userEvent.click(run);
  expect(await main().findByRole("heading", { name: "v0.1.0/aoa5" })).toBeTruthy();
  expect(run.getAttribute("aria-current")).toBe("true");
  expect(window.location.search).toBe(archived5.search);
  expect(requests.every((r) => r.startsWith("GET "))).toBe(true);
});

test("an archived run shows its values, three states, warnings and pressure image", async () => {
  const requests = open(archived5.search);
  expect((await state("Execution")).getByText("Completed")).toBeTruthy();
  expect(await (await state("Numerical convergence")).findByText("Converged")).toBeTruthy();
  expect((await state("Numerical convergence")).getByText(/from iteration 715/)).toBeTruthy();
  expect((await state("Physical validation")).getByText("Not validated")).toBeTruthy();
  expect(main().getByText("0.527214").title).toBe("0.527213642142");
  expect(main().getByText("0.0116359")).toBeTruthy();
  expect(main().getByText(/positive nose up/)).toBeTruthy();
  expect(main().getByText(/did not run it/)).toBeTruthy();
  const image = await main().findByRole("img", { name: "Pressure, v0.1.0/aoa5, archived" });
  expect(image.getAttribute("src")).toMatch(/^blob:/);
  expect(requests).toContain(`GET /api/v1${imageOf(archived5, "pressure-aoa5.png")}`);

  const recorded = (body(archived5.assessment) as Assessment).warnings as { message: string }[];
  expect(recorded).toHaveLength(5);
  for (const { message } of recorded) expect(side().getByText(message)).toBeTruthy();
  expect(side().getByText("2,000,000")).toBeTruthy();
});

test("the speed image can be chosen", async () => {
  open(archived5.search);
  await userEvent.click(await main().findByRole("button", { name: "Speed" }));
  expect(await main().findByRole("img", { name: /^Speed, v0\.1\.0\/aoa5/ })).toBeTruthy();
});

test("a failed archived run shows its failure and no values", async () => {
  open(archivedFailed.search);
  expect((await state("Execution")).getByText("Failed")).toBeTruthy();
  expect(await (await state("Numerical convergence")).findByText("Not assessable")).toBeTruthy();
  expect(main().getAllByText(/freestreamValue/).length).toBeGreaterThan(0);
  expect(main().getByText(/No coefficients are reported/)).toBeTruthy();
  expect(main().queryByText("Lift coefficient, Cl")).toBeNull();
  expect(await main().findByText(/No pressure or velocity image is available/)).toBeTruthy();
  expect(main().queryByRole("img")).toBeNull();
  const evidence = await tab("Evidence");
  expect(evidence.getByText("The input files of this run were not published.")).toBeTruthy();
});

test("a converged synthetic run is marked as test data wherever it has values", async () => {
  open(synthetic.search, { [imageOf(synthetic, "history-5.csv")]: csv(HISTORY) });
  expect(await main().findByText("Synthetic test data, not CFD.")).toBeTruthy();
  expect(await (await state("Numerical convergence")).findByText("Converged")).toBeTruthy();
  expect((await state("Physical validation")).getByText("Not validated")).toBeTruthy();
  expect(await main().findByText("Synthetic, not CFD")).toBeTruthy();
  expect(main().getByText(/No pressure or velocity image is available/)).toBeTruthy();
  expect(main().queryByRole("button", { name: "Pressure" })).toBeNull();
});

test("a synthetic run that did not converge has no coefficients", async () => {
  open(syntheticUnconverged.search);
  expect((await state("Execution")).getByText("Completed")).toBeTruthy();
  expect(await (await state("Numerical convergence")).findByText("Not converged")).toBeTruthy();
  expect(main().getByText(/No coefficients are reported/)).toBeTruthy();
  const analysis = await tab("Analysis");
  const pressure = analysis.getByRole("row", { name: /^p / });
  expect(within(pressure).getAllByRole("cell").map((c) => c.textContent)).toEqual(["1 × 10^−4", "0.00100000"]);
});

test("a failed synthetic run is failed and synthetic", async () => {
  open(syntheticFailed.search);
  expect(await main().findByText("Synthetic test data, not CFD.")).toBeTruthy();
  expect((await state("Execution")).getByText("Failed")).toBeTruthy();
  expect(main().getAllByText(/stub failure/).length).toBeGreaterThan(0);
});

test("evidence lists every record and can be filtered", async () => {
  open(archived5.search);
  await main().findByRole("img");
  const evidence = await tab("Evidence");
  const total = list<Artifact>(archived5.artifacts).length;
  expect(evidence.getAllByRole("row")).toHaveLength(total + 1);
  expect(evidence.getByText(/22 records: 18 available, 4 unavailable/)).toBeTruthy();
  await userEvent.selectOptions(evidence.getByRole("combobox"), "figure");
  expect(evidence.getAllByRole("row")).toHaveLength(8);
});

test("events, provenance and revisions come from the records", async () => {
  open(archived0.search);
  await main().findByRole("heading", { name: "v0.1.0/aoa0" });
  const events = await tab("Events");
  expect(await events.findByText("Command line approval recorded")).toBeTruthy();
  const provenance = await tab("Provenance");
  expect(provenance.getByText(/Never recorded for this run: solver start time/)).toBeTruthy();
  expect(provenance.getByText(archived0.run.environment_image ?? "")).toBeTruthy();
  const revisions = await tab("Revisions");
  expect(revisions.getAllByRole("row")).toHaveLength(3);
  expect(within(revisions.getByRole("row", { name: /used by this run/ })).getByText("2")).toBeTruthy();
});

test("tabs can be used with the keyboard", async () => {
  open(archived5.search);
  screen.getByRole("tab", { name: "Analysis" }).focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Evidence" }));
  await userEvent.keyboard("{End}");
  expect(screen.getByRole("tab", { name: "Revisions" }).getAttribute("aria-selected")).toBe("true");
});

test("the bottom panel can be hidden, and a tab opens it again", async () => {
  open(archived5.search);
  await userEvent.click(screen.getByRole("button", { name: "Hide panel" }));
  expect(screen.queryByRole("tabpanel")).toBeNull();
  await tab("Events");
  expect(await screen.findByText("Solver exited")).toBeTruthy();
});

test("the results point to the warnings", async () => {
  open(archived5.search);
  const link = await main().findByRole("link", { name: "5 engineering warnings apply to this run" });
  expect(document.querySelector(link.getAttribute("href") ?? "")?.textContent).toMatch(/Mesh independence/);
});

test("loading is announced and shows no values", async () => {
  open(archived5.search, { [archived5.assessment]: "pending", [archived5.artifacts]: "pending" });
  expect((await state("Numerical convergence")).getByText("Loading")).toBeTruthy();
  expect(main().getByText("Loading the assessment…")).toBeTruthy();
  expect(main().queryByText(/recorded\.$/)).toBeNull();
  expect(main().queryByRole("img")).toBeNull();
});

test("without the API there is an error and nothing else, until it answers", async () => {
  open("", { "*": "offline" });
  expect(await screen.findByText("API unavailable")).toBeTruthy();
  expect(await screen.findByText("Could not load projects.")).toBeTruthy();
  expect(screen.queryByText(/NACA/)).toBeNull();
  serve();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("API ready")).toBeTruthy();
  expect(await screen.findByText(/archived baseline/)).toBeTruthy();
});

test("the header notices when the API stops", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  open();
  expect(await screen.findByText("API ready")).toBeTruthy();
  serve({ "*": "offline", "/health/ready": "offline" });
  act(() => { vi.advanceTimersByTime(15_000); });
  expect(await screen.findByText("API unavailable")).toBeTruthy();
  expect(screen.getByText(/archived baseline/)).toBeTruthy();
});

test("one part can fail without hiding the others", async () => {
  open(archived5.search, {
    [archived5.assessment]: failed(500, "internal_error", "An internal error occurred."),
  });
  expect(await main().findByRole("img")).toBeTruthy();
  expect((await state("Numerical convergence")).getByText("Unavailable")).toBeTruthy();
  expect(side().getByText("Could not load the warnings.")).toBeTruthy();
  expect(side().queryByText(/no warnings/)).toBeNull();
});

test("a damaged figure shows why, and no other image", async () => {
  open(archived5.search, {
    [imageOf(archived5, "pressure-aoa5.png")]: failed(409, "evidence_integrity", "The file has changed."),
  });
  expect(await main().findByText("evidence_integrity")).toBeTruthy();
  expect(main().queryByRole("img")).toBeNull();
});

test("an unavailable figure gives its reason", async () => {
  const [figure] = list<Artifact>(archived5.artifacts).filter((a) => a.name.endsWith("pressure-aoa5.png"));
  const gone = { ...figure, availability: "unavailable", unavailable_reason: "Kept elsewhere." };
  open(archived5.search, { [archived5.artifacts]: page([gone]) });
  expect(await main().findByText(/This figure is unavailable. Kept elsewhere./)).toBeTruthy();
  expect(main().queryByRole("img")).toBeNull();
});

test("an unassessed run has no state that was not recorded", async () => {
  open(archived5.search, { [archived5.assessment]: failed(404, "not_assessed", "Not assessed.") });
  expect(await (await state("Numerical convergence")).findByText("Not assessed")).toBeTruthy();
  expect((await state("Physical validation")).getByText("Not assessed")).toBeTruthy();
  expect(main().getByText(/has not been assessed/)).toBeTruthy();
});

test("empty projects, cases and evidence are said to be empty", async () => {
  open("", { "/projects?limit=100&offset=0": page([]), "/cases?limit=100&offset=0": page([]) });
  expect(await screen.findByText(/No projects yet/)).toBeTruthy();
});

test("a case without runs says so and still shows its configuration", async () => {
  open(`?case=${archived5.caseId}`, { [archived5.runs]: page([]) });
  expect(await main().findByText(/No run is recorded for this case/)).toBeTruthy();
  expect(side().getByText(/the latest of this case/)).toBeTruthy();
});

test("a run is not shown under another case", async () => {
  open(`?case=${archived0.caseId}&run=${archived5.run.id}`);
  expect(await main().findByText(/This case has no run with the ID/)).toBeTruthy();
});

test("values of the previous run disappear while the next one loads", async () => {
  open(archived5.search, { [archived0.assessment]: "pending" });
  await main().findByText("0.527214");
  await userEvent.click(await screen.findByRole("button", { name: /v0\.1\.0\/aoa0(?!-)/ }));
  await waitFor(() => { expect(main().getByRole("heading", { name: "v0.1.0/aoa0" })).toBeTruthy(); });
  expect(screen.queryByText("0.527214")).toBeNull();
});

test.each([["archived", archived5], ["synthetic and failed", syntheticFailed]])(
  "no accessibility violations, %s run",
  async (_, of) => {
    open(of.search);
    await screen.findByText("API ready");
    await main().findByText(/^(Lift coefficient, Cl|No coefficients are reported.*)$/);
    await waitFor(() => { expect(screen.queryAllByText(/^Loading/)).toHaveLength(0); });
    // jsdom does not lay anything out, so colour contrast is checked in a real browser.
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
  },
);
