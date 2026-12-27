// SPDX-License-Identifier: Apache-2.0
// The charts of a pair, in the comparison view, from the recorded answers and the runs' files.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { beforeEach, expect, test, vi } from "vitest";

import type { Drawing, Overlay } from "../src/chartjs";
import type { Plot } from "../src/plots";
import type { View } from "../src/view";
import {
  archived0, archived5, archivedFailed, compared, executed0, executed5, failed, imageOf, later, list,
  type Override, page, pairOf, type Recorded, withExecuted,
} from "./api";
import { address, main, nothingCompared, open } from "./compare";
import { csv, HISTORY, HISTORY_0, WALL, WALL_0 } from "./csv";

// jsdom has no canvas. This stands in for the drawing only, and records what it is told.
type Record = { plot: Plot; synthetic: boolean; gone: boolean; view?: View; hidden?: ReadonlySet<string>; overlay?: Overlay };
const drawn: Record[] = [];
vi.mock("../src/chartjs", () => ({
  draw: (_: HTMLCanvasElement, plot: Plot, synthetic: boolean): Drawing => {
    const record: Record = { plot, synthetic, gone: false };
    drawn.push(record);
    return {
      area: () => ({ left: 0, top: 0, right: 1000, bottom: 100 }),
      show: (view, hidden) => { Object.assign(record, { view, hidden }); },
      overlay: (overlay) => { record.overlay = overlay; },
      destroy: () => { record.gone = true; },
    };
  },
}));
beforeEach(() => { drawn.length = 0; });

const file = (of: Recorded, name: string) => imageOf(of, name);
const FILES = {
  [file(archived0, "history-0.csv")]: csv(HISTORY_0),
  [file(archived0, "wall-0.csv")]: csv(WALL_0),
  [file(archived5, "history-5.csv")]: csv(HISTORY),
  [file(archived5, "wall-5.csv")]: csv(WALL),
};
const compare = (reference: Recorded, other: Recorded, overrides: { [path: string]: Override } = {}) =>
  open(address(reference, other), { ...FILES, ...overrides });

const CL = /^Lift coefficient, Cl/;
const CD = /^Drag coefficient, Cd/;
const CP = /^Surface pressure coefficient, Cp/;
const YPLUS = /^Wall y\+/;
/** What is on the canvas of one chart now. */
function on(title: RegExp) {
  const last = drawn.filter((d) => !d.gone && title.test(d.plot.title)).at(-1);
  if (!last) throw new Error(`Nothing is drawn for ${String(title)}`);
  return last;
}
const titles = () => drawn.filter((d) => !d.gone).map((d) => d.plot.title);
const figure = async (name: RegExp) => {
  const found = await main().findByRole("figure", { name });
  // An effect draws the chart, which on a busy computer can be after its figure has appeared.
  await waitFor(() => { expect(titles().some((t) => found.getAttribute("aria-label")?.startsWith(t))).toBe(true); });
  return within(found);
};
const last = (title: RegExp, run: string) =>
  on(title).plot.series.find((s) => s.name.startsWith(run))?.points.at(-1)?.y;

test("the four charts draw both runs, each from its own files", async () => {
  const requests = compare(archived0, archived5);
  await figure(YPLUS);
  expect(titles()).toEqual([
    "Lift coefficient, Cl", "Drag coefficient, Cd", "Surface pressure coefficient, Cp", "Wall y+",
  ]);
  expect(on(CL).plot.series.map((s) => s.name)).toEqual(["Reference, 0°", "Other, 5°"]);
  expect([last(CL, "Reference"), last(CL, "Other")]).toEqual([6.00465653565e-10, 0.527213642142]);
  expect([last(CD, "Reference"), last(CD, "Other")]).toEqual([0.00880579891091, 0.0116358902154]);
  // The last upper face, at x/c 0.99995.
  expect([last(CP, "Reference"), last(CP, "Other")]).toEqual([0.21479937049288889, 0.1986575870942222]);
  expect([last(YPLUS, "Reference"), last(YPLUS, "Other")]).toEqual([39.8732518493, 33.7951884557]);
  // Each file is read once for both of its charts. The fields beside them read their own images.
  const images = [file(archived0, "pressure-aoa0.png"), file(archived5, "pressure-aoa5.png")];
  const read = requests.filter((r) => r.endsWith("/content") && !images.some((i) => r.endsWith(i)));
  expect(read.sort()).toEqual(Object.keys(FILES).map((f) => `GET /api/v1${f}`).sort());
});

test("each chart says which runs it draws, and from which files", async () => {
  compare(archived0, archived5);
  const cp = await figure(/^Surface pressure coefficient, Cp, reference 0° and other 5°$/);
  for (const [of, name] of [[archived0, "wall-0.csv"], [archived5, "wall-5.csv"]] as const) {
    expect(cp.getByText(of.run.id)).toBeTruthy();
    expect(cp.getByText(`baseline/data/${name}`)).toBeTruthy();
  }
  expect(cp.getAllByRole("link").map((l) => l.getAttribute("href")))
    .toEqual([`/api/v1${file(archived0, "wall-0.csv")}`, `/api/v1${file(archived5, "wall-5.csv")}`]);
  expect(cp.getByRole("link", { name: "Download the file of the reference run" })).toBeTruthy();
  expect(within(cp.getByRole("group", { name: "Show or hide a curve" })).getAllByRole("button").map((b) => b.textContent))
    .toEqual(["Reference, 0°, upper surface", "Reference, 0°, lower surface", "Other, 5°, upper surface", "Other, 5°, lower surface"]);
});

test("warnings are shown with the run they are about", async () => {
  compare(archived0, archived5);
  const cp = await figure(CP);
  expect(cp.getByText(/suction peak is unsuitable/).textContent).toMatch(/^Other, 5°: /);
  expect(on(CP).plot.markers).toEqual([
    { x: 0.008697037876715, y: -1.7558779622533331, label: "Other, 5°: suction peak, low y+" },
  ]);
  const yPlus = await figure(YPLUS);
  expect(yPlus.getAllByText(/^Reference, 0°: /).map((n) => n.textContent)).toEqual([
    "Reference, 0°: y+ is below 30 on 23 upper and 23 lower wall faces, where the wall functions are unsuitable.",
  ]);
  expect(yPlus.getByText(/^Other, 5°: y\+ is below 30 on 23 upper and 25 lower/)).toBeTruthy();
  expect((await figure(CL)).queryByText(/^(Reference|Other), .°: /)).toBeNull();
});

const readout = (of: Awaited<ReturnType<typeof figure>>) => of.getByRole("status").textContent;
async function press(name: RegExp, keys: string) {
  (await figure(name)).getByRole("group", { name: /, chart\./ }).focus();
  await userEvent.keyboard(keys);
}

test("a reading gives the exact values of both runs, and other charts stay as they are", async () => {
  compare(archived0, archived5);
  await press(CD, "{Home}");
  expect(readout(await figure(CD))).toBe("Iteration 1 Reference, 0° 1.30593610991 Other, 5° 2.11675781826");
  await press(CP, "{Home}{ArrowRight}");
  expect(readout(await figure(CP))).toBe(
    "x/c 2.409308193033 × 10^−4 Reference, 0°, upper surface 0.9591239860399999 " +
    "Reference, 0°, lower surface 0.9591239864866666 Other, 5°, upper surface −0.5395974864511112 " +
    "Other, 5°, lower surface 0.3092624874733333",
  );
  expect(on(CL).overlay?.cursor).toBeNull();
  await userEvent.click((await figure(CP)).getByRole("button", { name: "Clear reading" }));
  expect(on(CP).overlay?.cursor).toBeNull();
  const canvas = document.querySelector("canvas") as HTMLCanvasElement;
  fireEvent.pointerMove(canvas, { clientX: 1000, clientY: 50 });
  expect(readout(await figure(CL))).toBe("Iteration 2,000 Reference, 0° 6.00466 × 10^−10 Other, 5° 0.527214");
});

test("zoom, final window, hidden curves and the expanded chart work as for one run", async () => {
  compare(archived0, archived5);
  const cl = await figure(CL);
  await userEvent.click(cl.getByRole("button", { name: "Final window" }));
  expect(on(CL).view?.x).toEqual([1901, 2000]);
  // The height holds both runs, 0 and 0.527.
  expect(on(CL).view?.y[0]).toBeLessThan(0);
  expect(on(CL).view?.y[1]).toBeGreaterThan(0.527213642142);
  expect(on(CD).view).toEqual(on(CD).plot.full);
  await userEvent.click(cl.getByRole("button", { name: "Reference, 0°" }));
  await userEvent.click(cl.getByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog", { name: "Lift coefficient, Cl, reference 0° and other 5°" }));
  expect(on(CL).view?.x).toEqual([1901, 2000]);
  expect([...(on(CL).hidden ?? [])]).toEqual(["Reference, 0°"]);
  expect(dialog.getAllByText("Archived")).toHaveLength(2);
  expect(dialog.getAllByText("Not validated")).toHaveLength(2);
  expect(dialog.getByText(archived0.run.id)).toBeTruthy();
  await userEvent.click(dialog.getByRole("button", { name: "Reset" }));
  expect(on(CL).view).toEqual(on(CL).plot.full);
  await userEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(cl.getByRole<HTMLButtonElement>("button", { name: "Reset" }).disabled).toBe(true);
});

test("the final window fits the curves that are shown, so that one run's changes can be seen", async () => {
  compare(archived0, archived5);
  const cl = await figure(CL);
  await userEvent.click(cl.getByRole("button", { name: "Reference, 0°" }));
  await userEvent.click(cl.getByRole("button", { name: "Final window" }));
  expect(on(CL).view?.x).toEqual([1901, 2000]);
  // In history-5.csv, Cl is 0.5272 throughout iterations 1901 to 2000.
  expect(on(CL).view?.y[0]).toBeGreaterThan(0.527);
  expect(on(CL).view?.y[1]).toBeLessThan(0.528);
  // Showing the other run again does not move the view. The button fits both.
  await userEvent.click(cl.getByRole("button", { name: "Reference, 0°" }));
  expect(on(CL).view?.y[0]).toBeGreaterThan(0.527);
  await userEvent.click(cl.getByRole("button", { name: "Final window" }));
  expect(on(CL).view?.y[0]).toBeLessThan(0);
});

test("a run without a value at an iteration is not read as its last one", async () => {
  compare(archived0, archived5, {
    [file(archived5, "history-5.csv")]: csv(HISTORY.split("\n").slice(0, 1951).join("\n")),
  });
  const cl = await figure(CL);
  expect(cl.getByText(/^Other, 5°: The file ends at iteration 1,950/)).toBeTruthy();
  expect(cl.queryByRole("button", { name: "Final window" })).toBeNull();
  await press(CL, "{End}");
  expect(readout(cl)).toBe("Iteration 2,000 Reference, 0° 6.00465653565 × 10^−10 Other, 5° Not recorded");
  expect(on(CL).overlay?.cursor?.points).toHaveLength(1);
});

test("in the other order the runs change places in every chart", async () => {
  compare(archived5, archived0);
  await figure(/^Wall y\+, reference 5° and other 0°$/);
  expect(on(CL).plot.series.map((s) => s.name)).toEqual(["Reference, 5°", "Other, 0°"]);
  expect([last(CL, "Reference"), last(CL, "Other")]).toEqual([0.527213642142, 6.00465653565e-10]);
  expect([last(YPLUS, "Reference"), last(YPLUS, "Other")]).toEqual([33.7951884557, 39.8732518493]);
  expect(on(CP).plot.markers.map((m) => m.label)).toEqual(["Reference, 5°: suction peak, low y+"]);
});

test("executed runs are drawn from their own files, and not from the archive's", async () => {
  const requests = compare(executed0, executed5, {
    ...withExecuted,
    [file(executed0, "history-0.csv")]: csv(HISTORY_0),
    [file(executed0, "wall-0.csv")]: csv(WALL_0),
    [file(executed5, "history-5.csv")]: csv(HISTORY),
    [file(executed5, "wall-5.csv")]: csv(WALL),
  });
  const cl = await figure(CL);
  expect(cl.getByText(executed0.run.id)).toBeTruthy();
  expect(cl.getByText("assessment/history-5.csv")).toBeTruthy();
  for (const path of Object.keys(FILES)) expect(requests).not.toContain(`GET /api/v1${path}`);
});

test.each<[string, Override, string]>([
  ["damaged", csv(HISTORY.replace(/\n5,[^,]+/, "\n5,nan")), "malformed_evidence"],
  ["with a gap", csv(HISTORY.replace(/\n1946,.*/, "")), "malformed_evidence"],
  ["modified", failed(409, "evidence_integrity", "Evidence was modified."), "evidence_integrity"],
  ["missing", failed(404, "evidence_unavailable", "Evidence is missing."), "evidence_unavailable"],
])("a history that is %s in one run leaves both out, and the surface charts stay", async (_, answer, code) => {
  compare(archived0, archived5, { [file(archived5, "history-5.csv")]: answer });
  const alert = within(await main().findByRole("alert"));
  expect(alert.getByText("Could not load the iteration history of the other run.")).toBeTruthy();
  expect(alert.getByText(code)).toBeTruthy();
  expect(main().getByText("Cl and Cd are not drawn, because their charts need the iteration history of both runs.")).toBeTruthy();
  await figure(YPLUS);
  expect(titles()).toEqual(["Surface pressure coefficient, Cp", "Wall y+"]);
});

test("a run without a file is named, with the recorded reason, and no other file is read for it", async () => {
  const artifacts = list<{ name: string; availability: string; unavailable_reason: string | null }>(archived0.artifacts);
  const gone = artifacts.map((a) => a.name.endsWith("wall-0.csv")
    ? { ...a, availability: "unavailable", unavailable_reason: "The file was deleted." } : a);
  const requests = compare(archived0, archived5, { [archived0.artifacts]: page(gone) });
  expect(await main().findByText("Reference, 0°: The wall data of this run is unavailable. The file was deleted.")).toBeTruthy();
  await figure(CD);
  expect(titles()).toEqual(["Lift coefficient, Cl", "Drag coefficient, Cd"]);
  expect(requests).not.toContain(`GET /api/v1${file(archived0, "wall-0.csv")}`);
});

test("wall data of another angle are refused, for the run they are listed for", async () => {
  compare(archived0, archived5, { [file(archived0, "wall-0.csv")]: csv(WALL) });
  await waitFor(() => { expect(main().getAllByText("evidence_of_another_angle")).toHaveLength(2); });
  expect(main().getAllByText("Reference, 0°: this run cannot be drawn.")).toHaveLength(2);
  await figure(CL);
  expect(titles()).toEqual(["Lift coefficient, Cl", "Drag coefficient, Cd"]);
});

test("without one of the assessments nothing is marked for that run, and its charts say so", async () => {
  compare(archived0, archived5, { [archived5.assessment]: failed(500, "internal_error", "An internal error occurred.") });
  expect((await figure(CP)).getByText(/^Other, 5°: Its assessment could not be read/)).toBeTruthy();
  expect(on(CP).plot.markers).toEqual([]);
  expect((await figure(CL)).queryByRole("button", { name: "Final window" })).toBeNull();
});

test("a withheld pair has no chart, and its files are not read", async () => {
  const requests = compare(archivedFailed, archived5);
  await main().findByText("Comparison withheld");
  await main().findAllByText(/evidence records (of this run )?are/);
  expect(nothingCompared()).toBe(true);
  expect(drawn).toHaveLength(0);
  expect(requests.filter((r) => r.endsWith("/content"))).toEqual([]);
});

test("a swap removes every chart at once, and a file that arrives late is not drawn", async () => {
  let arrive: (value: Response) => void = () => {};
  const slow = new Promise<Response>((resolve) => { arrive = resolve; });
  const reverse = later();
  compare(archived0, archived5, {
    [file(archived5, "history-5.csv")]: slow, [pairOf(archived5, archived0)]: reverse.answer,
  });
  await figure(YPLUS);
  expect(main().getByText("Loading the iteration history of both runs…")).toBeTruthy();
  act(() => { main().getByRole("button", { name: "Swap" }).click(); });
  expect(titles()).toEqual([]);
  expect(nothingCompared()).toBe(true);
  // The first request ends here. Its answer belongs to the pair that was replaced.
  const before = drawn.length;
  await act(async () => { arrive(csv(HISTORY)); await slow; });
  expect(drawn).toHaveLength(before);
  await act(async () => { reverse.send({ ...compared(archived5, archived0), status: "withheld", differences: null, reasons: ["Changed."] }); await reverse.answer; });
  expect(await main().findByText("Changed.")).toBeTruthy();
  expect(titles()).toEqual([]);
  expect(nothingCompared()).toBe(true);
});

test("a refresh reads the files again and keeps no zoom, reading or curve of before", async () => {
  const requests = compare(archived0, archived5);
  await userEvent.click((await figure(CL)).getByRole("button", { name: "Final window" }));
  const count = () => requests.filter((r) => r === `GET /api/v1${file(archived0, "history-0.csv")}`).length;
  expect(count()).toBe(1);
  act(() => { screen.getByRole("button", { name: "Refresh" }).click(); });
  expect(titles()).toEqual([]);
  await figure(CL);
  expect(count()).toBe(2);
  expect(on(CL).view).toEqual(on(CL).plot.full);
});

test("no accessibility violations with the charts of a pair, small and expanded", async () => {
  compare(archived0, archived5);
  await figure(YPLUS);
  await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Asking)/)).toHaveLength(0); });
  const violations = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } }))
    .violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`);
  expect(await violations()).toEqual([]);
  await userEvent.click((await figure(CP)).getByRole("button", { name: "Expand" }));
  expect(await violations()).toEqual([]);
});
