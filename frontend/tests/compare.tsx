// SPDX-License-Identifier: Apache-2.0
// Opens the comparison view and finds its parts.
import { render, screen, within } from "@testing-library/react";

import { App } from "../src/components/App";
import { type Override, type Recorded, serve } from "./api";

/** The address of an ordered pair. */
export const address = (reference: Recorded, other: Recorded) => `?${new URLSearchParams({
  view: "compare",
  reference_case: reference.caseId, reference: reference.run.id,
  other_case: other.caseId, other: other.run.id,
})}`;

export function open(search = "", overrides: Record<string, Override> = {}) {
  window.history.replaceState(null, "", `/${search}`);
  const requests = serve(overrides);
  render(<App />);
  return requests;
}

export const main = () => within(screen.getByRole("main"));
export const picker = (name: string) => within(main().getByRole("group", { name }));
/** By its caption. A search by role reads the style of every element, which is slow here. */
export async function table(caption: RegExp) {
  const found = (await main().findByText(caption, { selector: "caption" })).closest("table");
  if (!found) throw new Error("A caption without a table");
  return within(found);
}
export const differences = () => table(/^Differences/);
export const cells = (of: Awaited<ReturnType<typeof table>>, row: RegExp) =>
  within(of.getByRole("row", { name: row })).getAllByRole("cell").map((c) => c.textContent);
export const items = (name: string) =>
  within(main().getByRole("list", { name })).getAllByRole("listitem").map((i) => i.textContent);
/** Nothing that compares two runs is in the page. */
export const nothingCompared = () =>
  main().queryByText(/^Differences,/, { selector: "caption" }) === null &&
  main().queryByText("Charts", { selector: "h3" }) === null &&
  main().queryByText("Pressure and velocity fields", { selector: "h3" }) === null &&
  document.querySelector("main img, main canvas") === null;
