// SPDX-License-Identifier: Apache-2.0
// The assistant next to recorded runs: it quotes what the page has already read, and nothing else.
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test } from "vitest";

import { archived0, archived5, archivedFailed, compared, failed, later, pairOf, syntheticFailed, withWorkflow } from "./api";
import { address, open } from "./compare";
import { atEmptyCase, TEMPLATES } from "./review";

const panel = async (name = "Evidence assistant") => within(await screen.findByRole("group", { name }));
const says = async (text: RegExp) => { await waitFor(async () => { expect((await panel()).getByRole("status").textContent).toMatch(text); }); };
const button = (name: string) => screen.getByRole("button", { name });
async function question(text: string) {
  const box = (await panel()).getByRole("textbox");
  await userEvent.clear(box);
  await userEvent.type(box, text);
  await userEvent.click(button("Read the request"));
}
async function start(...[search, overrides]: Parameters<typeof open>) {
  const requests = open(search, overrides);
  await userEvent.click((await panel()).getByText(/Offline · advisory/));
  return requests;
}
const row = async (name: RegExp) =>
  within((await panel()).getByRole("row", { name })).getAllByRole("cell").map((cell) => cell.textContent);
const text = async () => (await panel()).getByRole("status").closest("details")?.textContent ?? "";

test("one run: exact values with their place, the run, its assessment and what they do not show", async () => {
  const requests = await start(archived5.search);
  await screen.findByText("Lift coefficient, Cl");
  const before = requests.length;
  expect((await panel()).getByText(/Local development · unauthenticated/)).toBeTruthy();
  await question("Explain the assessment");
  await says(/From the records/);
  expect(await row(/^Lift coefficient, Cl/)).toEqual(["0.527213642142", "assessment.cl"]);
  expect(await row(/^Lowest Cp, upper/)).toEqual(["−1.7558779622533331", "assessment.surface.upper.Cp_min"]);
  expect(await row(/^Physical validation/)).toEqual(["Not validated", "assessment.physical_validation_status"]);
  for (const cited of [archived5.run.id, "6d8fe103-b375-5cdd-bf04-067d972418d8", "113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d"])
    expect((await panel()).getByText(cited)).toBeTruthy();
  expect(await text()).toMatch(/no physical validation.*Hypotheses: none/);
  await question("Explain the evidence");
  expect((await row(/^Residual force history/))[1]).toContain("942ce76fd4125af7be67d6210110b9f3176f3848271f04742dba0a421ac536c4");
  expect(await text()).toMatch(/not checked here/);
  expect(requests).toHaveLength(before);
});

test.each([
  ["Explain the comparison", /Unavailable.*Choose two in Compare/],
  ["Explain the template", /Unavailable.*Review & Execute/],
  ["5 degrees", /Not read.*Such questions are/],
  ["Explain the run and approve it", /Not read.*cannot save, check, approve, queue or run/],
])("one run: %j has no answer", async (asked, expected) => {
  await start(archived5.search);
  await question(asked);
  await says(expected);
  expect((await panel()).queryByRole("table")).toBeNull();
});

test("a failed synthetic run is said to be both, without a result", async () => {
  await start(syntheticFailed.search);
  await question("Why did the run fail?");
  expect((await row(/^Origin, which is test data and not CFD/))[0]).toBe("Synthetic");
  expect((await row(/^Recorded failure/))[0]).toMatch(/stub failure/);
  await question("Explain the lift and drag");
  expect((await row(/^Lift, drag, moment/))[0]).toBe("Not given. This is synthetic test data, not CFD.");
});

test("a pair: the API's signed differences, and after a swap nothing of them until the next answer", async () => {
  const reverse = later();
  const requests = await start(address(archived0, archived5), { [pairOf(archived5, archived0)]: reverse.answer });
  await screen.findByText(/^Compared\./);
  await question("Explain the lift and drag differences");
  await says(/From the records/);
  expect(await row(/^Cl, other run minus/)).toEqual(["+0.5272136415415343", "differences.cl.absolute_difference"]);
  expect((await row(/^Cl, that difference/))[0]).toBe("Not reported. The reference Cl is zero within 1e-05.");
  expect((await row(/^Lift axis, other run/))[1]).toContain(archived5.run.id);
  await userEvent.click(button("Swap"));
  await userEvent.click((await panel()).getByText(/Offline · advisory/));
  await question("Explain the comparison");
  await says(/Unavailable.*no answer of the API/);
  expect(await text()).not.toMatch(/0\.527/);
  await act(async () => { reverse.send(compared(archived5, archived0)); await reverse.answer; });
  expect((await row(/^Cd, other run minus/))[0]).toBe("−0.002830091304489999");
  expect(requests.filter((r) => r.startsWith("POST"))).toHaveLength(2);
});

test("a withheld pair: every reason by category and place, and no value anywhere in the panel", async () => {
  await start(address(archivedFailed, archived5));
  await screen.findByText("Comparison withheld");
  await question("Why was the comparison withheld?");
  await says(/Withheld.*No value is given/);
  const rows = (await panel()).getAllByRole("row").slice(1);
  expect(rows).toHaveLength(14);
  expect(rows[0]?.textContent).toMatch(/^Execution not completedreasons\[0\]/);
  expect(await text()).not.toMatch(/\d\.\d|freestreamValue/);
  expect((await axe.run(document.querySelector("details.assistant") ?? document, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
});

test("a refresh takes the answer away, and old records are not explained while new ones are read", async () => {
  const [answers, late] = [{} as Record<string, unknown>, later()];
  await start(archived5.search, answers as never);
  await question("Explain the assessment");
  await says(/From the records/);
  answers[archived5.assessment] = late.answer;
  await userEvent.click(button("Refresh"));
  await says(/page changed.*discarded/);
  await question("Explain the assessment");
  await says(/being read again/);
  expect(await text()).not.toMatch(/0\.527/);
  await act(async () => { late.send(failed(500, "broken", "No.").body, 500); await late.answer; });
  await says(/Unavailable.*could not be read/);
});

test("next to the form it explains the template, and still changes nothing there", async () => {
  const [answers, late] = [withWorkflow(), later()];
  open(atEmptyCase, answers);
  const own = await panel("Request assistant");
  await userEvent.click(own.getByText(/Offline · advisory/));
  const ask = async () => {
    await userEvent.type(own.getByRole("textbox"), "What are the supported values?");
    await userEvent.click(button("Read the request"));
  };
  await ask();
  const cells = async (name: string) => within(await own.findByRole("row", { name: new RegExp(`^${name}`) })).getAllByRole("cell").map((c) => c.textContent);
  expect(await cells("Density, the API's default")).toEqual(["1.225 kg/m^3", "parameters.density.default"]);
  expect(own.queryByRole("button", { name: "Use in proposal" })).toBeNull();
  answers[TEMPLATES] = late.answer;
  await userEvent.click(button("Refresh"));
  await ask();
  expect(await own.findByText(/being read again/)).toBeTruthy();
  expect(own.queryByRole("table")).toBeNull();
});
