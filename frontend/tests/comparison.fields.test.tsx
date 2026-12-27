// SPDX-License-Identifier: Apache-2.0
// The recorded pressure and velocity images of two compared runs, side by side.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test, vi } from "vitest";

import { ApiError, type Artifact } from "../src/api/client";
import { ComparisonFields } from "../src/components/ComparisonFields";
import type { EligiblePair, PairRun } from "../src/pair";
import {
  archived0, archived5, archivedFailed, eligible, executed0, executed5, failed, imageOf, later,
  type Override, serve,
} from "./api";
import { address, open } from "./compare";

// The charts of a run draw on a canvas, which jsdom does not have.
vi.mock("../src/chartjs", () => ({
  draw: () => ({ area: () => null, show: () => {}, overlay: () => {}, destroy: () => {} }),
}));

const show = (pair: EligiblePair, overrides: Record<string, Override> = {}) => {
  const requests = serve(overrides);
  render(<ComparisonFields pair={pair} />);
  return requests;
};
/** Everything about one run, found by the heading that names its role, run and angle. */
const side = (name: string) => within(screen.getByRole("group", { name }));
const REFERENCE = "Reference run, v0.1.0/aoa0, 0°";
const OTHER = "Other run, v0.1.0/aoa5, 5°";
/** Pictures of different sizes, so that one cannot pass for another. */
const picture = (size: number) =>
  new Response("i".repeat(size), { headers: { "Content-Type": "image/png" } });

test("the same quantity of both runs is side by side, each with its role, run, angle and origin", async () => {
  const requests = show(eligible(archived0, archived5), {
    [imageOf(archived0, "pressure-aoa0.png")]: picture(10),
    [imageOf(archived5, "pressure-aoa5.png")]: picture(25),
  });
  for (const [name, size, file, origin, sha256] of [
    [REFERENCE, 10, "pressure-aoa0.png", "rendered 2026-12-24 from the unmodified baseline output", "7926d46f8a87…"],
    [OTHER, 25, "pressure-aoa5.png", "unmodified baseline output, 2026-12-23", "c954901f2cb5…"],
  ] as const) {
    const image = await side(name).findByRole<HTMLImageElement>("img");
    expect(image.alt).toBe(`Pressure, ${name}, archived`);
    expect(image.src).toBe(`blob:${size}`);
    expect(side(name).getByText("Archived")).toBeTruthy();
    expect(side(name).getByText(`baseline/figures/${file}`)).toBeTruthy();
    expect(side(name).getByText(`Origin: ${origin}`)).toBeTruthy();
    expect(side(name).getByText(sha256)).toBeTruthy();
  }
  await waitFor(() => { expect(requests).toHaveLength(2); });
});

const choose = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const alts = () => screen.queryAllByRole<HTMLImageElement>("img").map((i) => i.alt);

test("choosing a quantity changes both sides together, and nothing suggests a common scale", async () => {
  show(eligible(archived0, archived5));
  for (const name of ["Pressure", "Speed", "Velocity vectors"]) {
    await choose(name);
    await waitFor(() => {
      expect(alts()).toEqual([`${name}, ${REFERENCE}, archived`, `${name}, ${OTHER}, archived`]);
    });
    const pressed = screen.getAllByRole("button", { pressed: true });
    expect(pressed.map((b) => b.textContent)).toEqual([name]);
  }
  expect(screen.getByText(/own colour scale/).textContent).toBe(
    "Each image has its own colour scale and proportions. No record says that two images share a " +
    "scale, so the same colour can stand for different values. Read each image against its own scale.",
  );
});

/** The pair, with another evidence list for one of its runs. */
function withArtifacts(pair: EligiblePair, role: PairRun["role"], change: (all: Artifact[]) => Artifact[]): EligiblePair {
  const { artifacts } = pair[role];
  if (artifacts.state !== "ready") throw new Error("No evidence list");
  return { ...pair, [role]: { ...pair[role], artifacts: { state: "ready", value: change(artifacts.value) } } };
}
const isImage = (a: Artifact, name: string) => a.name.endsWith(name);

test("runs without field images say so on each side, and nothing is requested for them", () => {
  const requests = show(eligible(executed0, executed5));
  for (const [role, of, angle] of [["reference", executed0, "0°"], ["other", executed5, "5°"]] as const) {
    const name = `${role === "reference" ? "Reference" : "Other"} run, Run ${of.run.id.slice(0, 8)}, ${angle}`;
    expect(side(name).getByText("Executed")).toBeTruthy();
    expect(side(name).getByText(
      `No pressure or velocity image is recorded for the ${role} run. Images of other runs are not shown in its place.`,
    )).toBeTruthy();
  }
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByText(/colour scale/)).toBeNull();
  expect(requests).toEqual([]);
});

test("a quantity that only one run has is shown for that run, and is missing for the other", async () => {
  show(withArtifacts(eligible(archived0, archived5), "other", (all) => all.filter((a) => !isImage(a, "speed-aoa5.png"))));
  await choose("Speed");
  expect(await side(REFERENCE).findByRole("img", { name: /^Speed/ })).toBeTruthy();
  expect(side(OTHER).getByText("No speed image is recorded for the other run.")).toBeTruthy();
  expect(side(OTHER).queryByRole("img")).toBeNull();
});

test.each([
  ["The file was deleted.", "The pressure image of the reference run is unavailable. The file was deleted."],
  [null, "The pressure image of the reference run is unavailable. No reason recorded."],
])("an unavailable image is explained and not requested, reason %s", async (reason, text) => {
  const requests = show(withArtifacts(eligible(archived0, archived5), "reference", (all) => all.map((a) =>
    isImage(a, "pressure-aoa0.png") ? { ...a, availability: "unavailable", unavailable_reason: reason } : a)));
  expect(side(REFERENCE).getByText(text)).toBeTruthy();
  expect(await side(OTHER).findByRole("img")).toBeTruthy();
  expect(requests).toEqual([`GET /api/v1${imageOf(archived5, "pressure-aoa5.png")}`]);
});

test("an image whose hash no longer matches is refused on its side only", async () => {
  show(eligible(archived0, archived5), {
    [imageOf(archived5, "pressure-aoa5.png")]:
      failed(409, "evidence_integrity", "Evidence file does not match its recorded SHA-256"),
  });
  const alert = within(await side(OTHER).findByRole("alert"));
  expect(alert.getByText("Could not load the pressure image of the other run.")).toBeTruthy();
  expect(alert.getByText("Evidence file does not match its recorded SHA-256")).toBeTruthy();
  expect(alert.getByText("evidence_integrity")).toBeTruthy();
  expect(side(OTHER).queryByRole("img")).toBeNull();
  expect(await side(REFERENCE).findByRole("img")).toBeTruthy();
});

test("a file that is not an image, and one that cannot be drawn, are not shown", async () => {
  show(eligible(archived0, archived5), {
    [imageOf(archived0, "pressure-aoa0.png")]: new Response("<p>", { headers: { "Content-Type": "text/html" } }),
  });
  expect(within(await side(REFERENCE).findByRole("alert")).getByText("unexpected_response")).toBeTruthy();
  fireEvent.error(await side(OTHER).findByRole("img"));
  expect(side(OTHER).getByText("The file is intact but could not be displayed.")).toBeTruthy();
  expect(alts()).toEqual([]);
});

test("a list that cannot be read is an error on its side, and not a missing image", async () => {
  const pair = eligible(archived0, archived5);
  const error = new ApiError("internal_error", "An internal error occurred.", 500);
  show({ ...pair, reference: { ...pair.reference, artifacts: { state: "error", error } } });
  expect(side(REFERENCE).getByText("Could not load the images of the reference run.")).toBeTruthy();
  expect(side(REFERENCE).queryByText(/is recorded/)).toBeNull();
  expect(await side(OTHER).findByRole("img")).toBeTruthy();
});

test("a file of one run is never shown for the other", async () => {
  const pair = eligible(archived0, archived5);
  const foreign = pair.other.artifacts.state === "ready" ? pair.other.artifacts.value : [];
  const requests = show(withArtifacts(pair, "reference", () => foreign));
  expect(side(REFERENCE).getByText(/^No pressure or velocity image is recorded for the reference run\./)).toBeTruthy();
  expect(await side(OTHER).findByRole("img")).toBeTruthy();
  expect(requests).toHaveLength(1);
});

test("one image is shown while the other is still on its way", async () => {
  const slow = later();
  show(eligible(archived0, archived5), { [imageOf(archived0, "pressure-aoa0.png")]: slow.answer });
  expect(await side(OTHER).findByRole("img")).toBeTruthy();
  expect(side(REFERENCE).getByRole("status").textContent).toBe("Loading the pressure image of the reference run…");
  await act(async () => { slow.sendImage(); await slow.answer; });
  expect(await side(REFERENCE).findByRole("img")).toBeTruthy();
});

test("an image that arrives after another quantity was chosen is not shown under its name", async () => {
  const slow = later();
  show(eligible(archived0, archived5), { [imageOf(archived0, "pressure-aoa0.png")]: slow.answer });
  await choose("Speed");
  const speeds = [`Speed, ${REFERENCE}, archived`, `Speed, ${OTHER}, archived`];
  await waitFor(() => { expect(alts()).toEqual(speeds); });
  await act(async () => { slow.sendImage(); await slow.answer; });
  expect(alts()).toEqual(speeds);
});

const swapped = ["Pressure, Reference run, v0.1.0/aoa5, 5°, archived", "Pressure, Other run, v0.1.0/aoa0, 0°, archived"];

test("a swap exchanges the images, and one that arrives late does not take the other's place", async () => {
  const slow = later();
  const [first, second] = [imageOf(archived0, "pressure-aoa0.png"), imageOf(archived5, "pressure-aoa5.png")];
  open(address(archived0, archived5), { [first]: slow.answer, [second]: picture(25) });
  await waitFor(() => { expect(alts()).toEqual([`Pressure, ${OTHER}, archived`]); });
  serve({ [first]: picture(10), [second]: picture(25) });
  await userEvent.click(screen.getByRole("button", { name: "Swap" }));
  await waitFor(() => { expect(alts()).toEqual(swapped); });
  await act(async () => { slow.sendImage(); await slow.answer; });
  expect(alts()).toEqual(swapped);
  expect(screen.getAllByRole<HTMLImageElement>("img").map((i) => i.src)).toEqual(["blob:25", "blob:10"]);
});

test("a withheld comparison requests and shows no image", async () => {
  const requests = open(address(archivedFailed, archived5));
  expect(await screen.findByText("Comparison withheld")).toBeTruthy();
  await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Asking)/)).toHaveLength(0); });
  expect(alts()).toEqual([]);
  expect(screen.queryByRole("group", { name: "Quantity shown for both runs" })).toBeNull();
  expect(requests.filter((r) => r.endsWith("/content"))).toEqual([]);
});

test("an image expands with its role, run, angle, states and provenance, and with its own colour scale", async () => {
  show(eligible(archived0, archived5));
  await userEvent.click(await side(OTHER).findByRole("button", { name: "Expand" }));
  const dialog = within(screen.getByRole("dialog", { name: "Pressure, other run, 5°, v0.1.0/aoa5" }));
  for (const text of ["Archived", "Converged", "Not validated", "baseline/figures/pressure-aoa5.png"])
    expect(dialog.getByText(text)).toBeTruthy();
  const image = dialog.getByRole<HTMLImageElement>("img", { name: /^Pressure, Other run/ });
  Object.defineProperty(image, "naturalWidth", { value: 1200 });
  fireEvent.load(image);
  await userEvent.click(dialog.getByRole("button", { name: "Zoom in" }));
  expect(dialog.getByRole("img", { name: "Colour scale of this figure" })).toBeTruthy();
  // The other side is not zoomed with it, and stays as it was after closing.
  await userEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(alts()).toEqual([`Pressure, ${REFERENCE}, archived`, `Pressure, ${OTHER}, archived`]);
});

test("inspecting one run shows its own images only, without a role or a word about the pair", async () => {
  const requests = open(archived5.search);
  const image = await screen.findByRole<HTMLImageElement>("img", { name: /^Pressure/ });
  expect(image.alt).toBe("Pressure, v0.1.0/aoa5, archived");
  await userEvent.click(screen.getByRole("button", { name: "Expand" }));
  expect(screen.getByRole("dialog", { name: "Pressure, v0.1.0/aoa5" })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Reference run|Other run|Each image has its own colour scale/);
  expect(requests.filter((r) => r.endsWith("/content"))).toEqual([`GET /api/v1${imageOf(archived5, "pressure-aoa5.png")}`]);
});

test.each(["images", "missing", "expanded"])("no accessibility violations, %s", async (state) => {
  show(state === "missing" ? eligible(executed0, executed5) : eligible(archived0, archived5));
  if (state !== "missing") await waitFor(() => { expect(alts()).toHaveLength(2); });
  if (state === "expanded") await userEvent.click(side(REFERENCE).getByRole("button", { name: "Expand" }));
  // The page around the component has the headings above its own.
  const rules = { "color-contrast": { enabled: false }, region: { enabled: false }, "page-has-heading-one": { enabled: false }, "heading-order": { enabled: false } };
  const result = await axe.run(document.body, { rules });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
});
