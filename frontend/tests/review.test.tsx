// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { expect, test } from "vitest";

import { answered, archived5, bodyOf, failed, later, LIST, page, withWorkflow, writes } from "./api";
import {
  add, address, APPROVED, atCase, atEmptyCase, CASE, CASES, DRAFT, EMPTY_CASE, EMPTY_PROJECT, form, INVALID, open,
  PROJECT, PROJECTS, proposalsOf, region, template, TEMPLATES, unfold,
} from "./review";

const click = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const query = () => Object.fromEntries(new URLSearchParams(window.location.search));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sent = () => writes.map(({ path, body }) => ({ path, body: JSON.parse(body) as unknown }));

// --- Navigation and what is shown ---

test("the view is next to Inspect and Compare, says who decides, and only reads by itself", async () => {
  const { requests } = open("");
  expect(screen.getByText("Read-only")).toBeTruthy();
  await click("Review & Execute");
  expect(query()).toEqual({ view: "review" });
  expect(screen.queryByText("Read-only")).toBeNull();
  expect(screen.getAllByText(/Local development · unauthenticated/).length).toBeGreaterThan(0);
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Project" }), PROJECT.id);
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: /^Case in/ }), CASE.id);
  await userEvent.click((await (await region("Proposals")).findAllByRole("button"))[0] as HTMLElement);
  await click("Refresh");
  window.history.back();
  await waitFor(() => { expect(query().proposal).toBeUndefined(); });
  expect(requests.every((r) => r.startsWith("GET "))).toBe(true);
});

test("the bookmarks of the other views stay as they were", async () => {
  open(`${archived5.search}&reference_case=a&reference=b`);
  await click("Review & Execute");
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Project" }), PROJECT.id);
  await click("Inspect");
  expect(query()).toEqual({
    case: archived5.caseId, run: archived5.run.id, reference_case: "a", reference: "b", project: PROJECT.id,
  });
  expect(await screen.findByRole("heading", { name: "v0.1.0/aoa5" })).toBeTruthy();
});

test("another project or case clears everything below it at once", async () => {
  const other = later();
  open(address({ project: PROJECT.id, workflow_case: CASE.id, proposal: APPROVED.id, execution: CASE.id }), {
    ...withWorkflow(), [proposalsOf(EMPTY_CASE.id)]: other.answer,
  });
  expect(await region("Selected proposal")).toBeTruthy();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Case in/ }), EMPTY_CASE.id);
  expect(query()).toEqual({ view: "review", project: PROJECT.id, workflow_case: EMPTY_CASE.id });
  expect(screen.queryByRole("region", { name: "Selected proposal" })).toBeNull();
  expect(screen.queryByText(/Same mesh/)).toBeNull();
  other.send({ items: [], total: 0 });
  expect(await screen.findByText("Nothing has been proposed for this case.")).toBeTruthy();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Project" }), EMPTY_PROJECT.id);
  expect(query()).toEqual({ view: "review", project: EMPTY_PROJECT.id });
  expect(screen.queryByRole("region", { name: "New proposal" })).toBeNull();
});

test.each([
  ["project", address({ project: CASE.id, workflow_case: CASE.id }), /There is no project with the ID/],
  ["case of another project", address({ project: EMPTY_PROJECT.id, workflow_case: CASE.id }), /This project has no case with the ID/],
  ["proposal of another case", address({ project: PROJECT.id, workflow_case: EMPTY_CASE.id, proposal: DRAFT.id }),
    /This case has no proposal with the ID/],
])("an unknown %s in the address shows nothing in its place", async (_, search, message) => {
  open(search);
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Selected proposal" })).toBeNull();
});

test("the history has every proposal, its decision and its label", async () => {
  open(atCase);
  const history = await region("Proposals");
  const rows = (await history.findAllByRole("row")).slice(1);
  expect(rows.map((row) => within(row).getAllByRole("cell")[0]?.textContent.slice(2))).toEqual(
    ["Superseded", "Invalid", "Rejected", "Approved", "Awaiting approval", "Draft"]);
  expect(rows[3]?.textContent).toContain("Approved by local-developer");
  expect(rows[5]?.textContent).toMatch(/Angle of attack: 5°/);
  expect(history.getByText(/oldest first. Local development · unauthenticated/)).toBeTruthy();
});

test("a proposal shows the original words as text, its parameters, and what was not stated", async () => {
  open(address({ project: PROJECT.id, workflow_case: CASE.id, proposal: APPROVED.id }));
  const selected = await region("Selected proposal");
  const words = document.querySelector(".verbatim");
  expect(words?.textContent).toBe("  5° at 30 m/s, please.\n\n<b>Same mesh</b> & fluid.\n");
  expect(words?.children).toHaveLength(0);
  expect(selected.getByText("30 m/s")).toBeTruthy();
  expect(selected.getByText("Not stated, default 1.225 kg/m³")).toBeTruthy();
  expect(selected.getByText(/local-developer \(Local development, unauthenticated\)/)).toBeTruthy();
});

test("a draft is said to be unchecked, and an invalid proposal gives the API's reasons", async () => {
  open(address({ project: PROJECT.id, workflow_case: CASE.id, proposal: DRAFT.id }));
  expect((await region("Selected proposal")).getByText(/The API has not checked it/)).toBeTruthy();
  window.history.pushState(null, "", address({ project: PROJECT.id, workflow_case: CASE.id, proposal: INVALID.id }));
  fireEvent.popState(window);
  expect((await region("Selected proposal")).getByText(/supports angle_of_attack of 0 or 5 deg only/)).toBeTruthy();
});

test("revisions are listed as stored configurations and lead to Inspect", async () => {
  open(atCase);
  const stored = await region("Stored configurations");
  expect(await stored.findAllByRole("row")).toHaveLength(3);
  expect(stored.getByText(/A revision never changes/)).toBeTruthy();
  await click(/Inspect this case/);
  expect(query()).toMatchObject({ case: CASE.id });
  expect(query().view).toBeUndefined();
});

// --- Creating records ---

test("a project is created once, selected, and read back from the API", async () => {
  const { answers } = open();
  const project = await unfold("Project");
  await userEvent.type(project.getByRole("textbox", { name: "Project name" }), "  Tail study ");
  await userEvent.type(project.getByRole("textbox", { name: /Description/ }), "For the tail");
  const created = { ...PROJECT, id: "11111111-1111-4111-8111-111111111111", name: "Tail study", description: "For the tail" };
  const answer = later();
  answers["POST /projects"] = answer.answer;
  const button = project.getByRole("button", { name: "Create project" });
  fireEvent.click(button);
  fireEvent.click(button);
  fireEvent.submit(screen.getByRole("form", { name: "New project" }));
  expect(sent()).toEqual([{ path: "/projects", body: { name: "Tail study", description: "For the tail" } }]);
  expect(writes[0]?.key).toMatch(UUID);
  expect(screen.getByRole("button", { name: "Sending…" }).closest("fieldset")?.disabled).toBe(true);
  add(answers, PROJECTS, created);
  answer.send(created, 201);
  expect(await screen.findByText(/was recorded/)).toBeTruthy();
  expect(query()).toEqual({ view: "review", project: created.id });
  expect(await screen.findByRole("combobox", { name: "Case in Tail study" })).toBeTruthy();
  expect(document.activeElement?.textContent).toMatch(/Tail study was recorded/);
  expect(writes).toHaveLength(1);
});

test("a case uses the template that the API lists", async () => {
  const { answers } = open(address({ project: EMPTY_PROJECT.id }));
  const created = { ...CASE, id: "22222222-2222-4222-8222-222222222222", project_id: EMPTY_PROJECT.id, name: "Tail at 5" };
  answers["POST /cases"] = { status: 201, body: created };
  for (const path of [proposalsOf(created.id), `/runs?case_id=${created.id}&limit=100&offset=0`, `/cases/${created.id}/revisions${LIST}`])
    answers[path] = page([]);
  const item = await unfold("Case");
  expect(item.getByText(/NACA 0012 aerofoil, steady incompressible flow, version 1\.0\.0, solved with simpleFoam/)).toBeTruthy();
  await userEvent.type(item.getByRole("textbox", { name: "Case name" }), "Tail at 5");
  add(answers, CASES, created);
  await userEvent.click(item.getByRole("button", { name: "Create case" }));
  expect(sent()).toEqual([{
    path: "/cases",
    body: { project_id: EMPTY_PROJECT.id, template_id: template(answers).id, name: "Tail at 5" },
  }]);
  await waitFor(() => { expect(query()).toEqual({ view: "review", project: EMPTY_PROJECT.id, workflow_case: created.id }); });
  expect(await screen.findByText("Nothing has been proposed for this case.")).toBeTruthy();
});

test("no case is created from a missing or ambiguous template", async () => {
  const answers = withWorkflow();
  const one = template(answers);
  answers[TEMPLATES] = page([one, { ...one, id: PROJECT.id, version: "2.0.0" }]);
  open(address({ project: PROJECT.id }), answers);
  expect(await screen.findByText(/lists 2 versions of the NACA 0012 template/)).toBeTruthy();
  expect(screen.queryByRole("form", { name: "New case" })).toBeNull();
  answers[TEMPLATES] = page([]);
  await click("Refresh");
  expect(await screen.findByText(/lists no NACA 0012 template/)).toBeTruthy();
});

test("the choices, units and defaults of a proposal come from the API's template", async () => {
  const answers = withWorkflow();
  // Not the real values, so that none of them can come from the workbench.
  Object.assign(template(answers).parameters, {
    angle_of_attack: { unit: "deg", required: true, supported: [2, 7.5] },
    density: { unit: "kg/m^3", required: false, default: 0.9, supported: [0.9, 1.1] },
  });
  open(atEmptyCase, answers);
  const proposal = await form("New proposal");
  const options = (name: RegExp) =>
    within(proposal.getByRole("combobox", { name })).getAllByRole("option").map((o) => o.textContent);
  expect(options(/Angle of attack/)).toEqual(["Choose a value", "2°", "7.5°"]);
  expect(options(/Density/)).toEqual(["Not stated. Default: 0.9 kg/m³", "0.9 kg/m³", "1.1 kg/m³"]);
  expect(options(/Kinematic viscosity/)[1]).toBe("1.5 × 10⁻⁵ m²/s");
  expect(options(/Mesh/)).toEqual(["Not stated. Default: revised", "revised"]);
  expect(proposal.queryByText(/Reynolds|Reference area/)).toBeNull();
});

test.each<[string, (parameters: Record<string, unknown>) => void]>([
  ["a parameter it does not know", (p) => { p.camber = p.chord; }],
  ["a parameter without a unit", (p) => { p.chord = { required: false, default: 1, supported: [1] }; }],
  ["a missing parameter", (p) => { delete p.span; }],
  ["no supported value", (p) => { p.angle_of_attack = { unit: "deg", required: true, supported: [] }; }],
  ["an optional parameter without a default", (p) => { p.density = { unit: "kg/m^3", required: false, supported: [1] }; }],
])("a template with %s has no form", async (_, edit) => {
  const answers = withWorkflow();
  edit(template(answers).parameters);
  open(atEmptyCase, answers);
  // For a new case and for a proposal.
  expect(await screen.findAllByText(/is not one this workbench understands/)).toHaveLength(2);
  expect(screen.queryByRole("form", { name: "New proposal" })).toBeNull();
});

const WORDS = "  Try 5 degrees <script>alert(1)</script>\n\nThanks & bye ";
async function propose(words = WORDS) {
  const proposal = await form("New proposal");
  await userEvent.selectOptions(proposal.getByRole("combobox", { name: /Angle of attack/ }), "5°");
  await userEvent.selectOptions(proposal.getByRole("combobox", { name: /Density/ }), "1.225 kg/m³");
  fireEvent.change(proposal.getByRole("textbox", { name: /Original request/ }), { target: { value: words } });
  await waitFor(() => { expect(proposal.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  return proposal;
}
const BODY = {
  case_id: EMPTY_CASE.id,
  parameters: { angle_of_attack: { value: 5, unit: "deg" }, density: { value: 1.225, unit: "kg/m^3" } },
  original_request: WORDS,
};
const RECORDED = {
  ...DRAFT,
  id: "33333333-3333-4333-8333-333333333333",
  case_id: EMPTY_CASE.id,
  original_request: WORDS,
  requested_parameters: { mesh: "revised", ...BODY.parameters },
};

test("a draft keeps the words exactly and only states what was chosen", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = { status: 201, body: RECORDED };
  const proposal = await propose();
  add(answers, proposalsOf(EMPTY_CASE.id), RECORDED);
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(sent()).toEqual([{ path: "/proposals", body: BODY }]);
  await region("Selected proposal");
  expect(query().proposal).toBe(RECORDED.id);
  expect(document.querySelector(".verbatim")?.textContent).toBe(WORDS);
  // The notice stays while the draft is checked and decided about, so it says only what happened.
  expect(screen.getByText(/A draft was recorded/).textContent).toBe(`A draft was recorded, ${RECORDED.id}. This checked and approved nothing.`);
  // Ready for another one, and nothing of the last is left in it.
  const again = await form("New proposal");
  expect(again.getByRole<HTMLSelectElement>("combobox", { name: /Angle of attack/ }).value).toBe("");
  expect(again.getByRole<HTMLTextAreaElement>("textbox", { name: /Original request/ }).value).toBe("");
});

test("without words or options nothing is made up for them", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = "pending";
  const proposal = await form("New proposal");
  await userEvent.selectOptions(proposal.getByRole("combobox", { name: /Angle of attack/ }), "0°");
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(sent()).toEqual([{
    path: "/proposals",
    body: { case_id: EMPTY_CASE.id, parameters: { angle_of_attack: { value: 0, unit: "deg" } } },
  }]);
});

test("a form says what is wrong with it, goes there, and sends nothing", async () => {
  open(atEmptyCase);
  const proposal = await form("New proposal");
  expect(screen.queryByText(/Choose a value for/)).toBeNull();
  fireEvent.change(proposal.getByRole("textbox"), { target: { value: "é".repeat(5001) } });
  await waitFor(() => { expect(proposal.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  await userEvent.click(proposal.getByRole("button"));
  const angle = proposal.getByRole("combobox", { name: /Angle of attack/ });
  expect(document.activeElement).toBe(angle);
  expect(angle.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(angle.getAttribute("aria-describedby") ?? "")?.textContent).toMatch(/Choose a value for angle of attack/);
  expect(proposal.getByText(/Use at most 5000 characters. This has 5001/)).toBeTruthy();
  expect(proposal.getByRole<HTMLTextAreaElement>("textbox").value).toHaveLength(5001);
  const project = await unfold("Project");
  await userEvent.type(project.getByRole("textbox", { name: "Project name" }), "   ");
  await userEvent.click(project.getByRole("button", { name: "Create project" }));
  expect(project.getByText("Enter a name.")).toBeTruthy();
  expect(writes).toHaveLength(0);
});

test("a refusal gives the API's reason, keeps the fields, and the next attempt is a new intent", async () => {
  const { answers } = open();
  answers["POST /projects"] = answered("projectRefused");
  const project = await unfold("Project");
  await userEvent.type(project.getByRole("textbox", { name: "Project name" }), "Tail");
  await userEvent.click(project.getByRole("button", { name: "Create project" }));
  expect(await screen.findByText("The project was not recorded.")).toBeTruthy();
  expect(screen.getByText("body.name: Value error, must not be blank")).toBeTruthy();
  expect(project.getByRole<HTMLInputElement>("textbox", { name: "Project name" }).value).toBe("Tail");
  await waitFor(() => { expect(project.getByRole<HTMLButtonElement>("button").disabled).toBe(false); });
  await userEvent.click(project.getByRole("button", { name: "Create project" }));
  expect(writes).toHaveLength(2);
  expect(writes[1]?.key).not.toBe(writes[0]?.key);
});

// --- Lost answers ---

test("after a lost answer only the identical request can follow, and a replay is recognised", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = "offline";
  const proposal = await propose();
  // The API recorded it, and only the answer was lost.
  add(answers, proposalsOf(EMPTY_CASE.id), RECORDED);
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(await screen.findByText("It is not known whether the draft was recorded.")).toBeTruthy();
  expect(await screen.findByText(/This one is new and has what was sent/)).toBeTruthy();
  expect(query().proposal).toBeUndefined();
  fireEvent.submit(screen.getByRole("form", { name: "New proposal" }));
  expect(writes).toHaveLength(1);
  answers["POST /proposals"] = Response.json(RECORDED, { status: 201, headers: { "Idempotency-Replayed": "true" } });
  await click("Send the same request again");
  expect(await screen.findByText(/repeated its first answer/)).toBeTruthy();
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ path: "/proposals", key: writes[0]?.key, body: writes[0]?.body });
  expect(query().proposal).toBe(RECORDED.id);
});

test("a lost request that the records show can be opened without sending anything", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = new Response("<html>", { status: 502 });
  const proposal = await propose();
  // Another draft that arrived meanwhile is not mistaken for it.
  add(answers, proposalsOf(EMPTY_CASE.id), { ...RECORDED, id: PROJECT.id, original_request: "Something else" });
  add(answers, proposalsOf(EMPTY_CASE.id), RECORDED);
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(await screen.findAllByRole("button", { name: "Open the new draft" })).toHaveLength(1);
  await click("Open the new draft");
  expect(query().proposal).toBe(RECORDED.id);
  expect(screen.queryByText(/It is not known/)).toBeNull();
  expect(writes).toHaveLength(1);
});

test("a lost request that the records do not have can be let go, after they were read", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = failed(500, "internal_error", "An internal error occurred.");
  const proposal = await propose();
  answers[proposalsOf(EMPTY_CASE.id)] = failed(503, "database_unavailable", "The database is busy.");
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(await screen.findByText(/The records have not been read again yet/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Stop following it" }).disabled).toBe(true);
  answers[proposalsOf(EMPTY_CASE.id)] = page([]);
  await click("Read the records again");
  expect(await screen.findByText(/do not have it. It could still arrive/)).toBeTruthy();
  await click("Stop following it");
  await waitFor(() => {
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save as draft" }).disabled).toBe(false);
  });
  expect(writes).toHaveLength(1);
});

test("a lost request is repeated only after the records were read again", async () => {
  const { answers } = open(atEmptyCase);
  const LISTED = proposalsOf(EMPTY_CASE.id);
  const again = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send the same request again" });
  answers["POST /proposals"] = "offline";
  const proposal = await propose();
  // First the records cannot be read, and then they take their time.
  answers[LISTED] = failed(503, "database_unavailable", "The database is busy.");
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(await screen.findByText(/The records have not been read again yet/)).toBeTruthy();
  expect(await screen.findByText("The database is busy.")).toBeTruthy();
  expect(again().disabled).toBe(true);
  fireEvent.click(again());
  const reading = later();
  answers[LISTED] = reading.answer;
  await click("Read the records again");
  expect(again().disabled).toBe(true);
  fireEvent.click(again());
  expect(writes).toHaveLength(1);
  reading.send({ items: [], total: 0 });
  expect(await screen.findByText(/do not have it. It could still arrive/)).toBeTruthy();
  answers[LISTED] = page([]);
  await click("Send the same request again");
  await waitFor(() => { expect(writes).toHaveLength(2); });
  expect(writes[1]).toMatchObject({ path: writes[0]?.path, key: writes[0]?.key, body: writes[0]?.body });
});

test("a proxy that refuses a repetition does not settle the lost request, the API does", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = "offline";
  await userEvent.click((await propose()).getByRole("button", { name: "Save as draft" }));
  await screen.findByText(/do not have it/);
  answers["POST /proposals"] = new Response(null, { status: 405 });
  await click("Send the same request again");
  expect(await screen.findByText("http_405")).toBeTruthy();
  expect(screen.getByText(/It is not known/)).toBeTruthy();
  await screen.findByText(/do not have it/);
  answers["POST /proposals"] = failed(404, "not_found", "Case does not exist.");
  await click("Send the same request again");
  expect(await screen.findByText("The draft was not recorded.")).toBeTruthy();
  expect(new Set(writes.map(({ key, body }) => JSON.stringify([key, body]))).size).toBe(1);
});

test("a lost request is still there after going elsewhere, with what was sent", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = "offline";
  await userEvent.click((await propose()).getByRole("button", { name: "Save as draft" }));
  await screen.findByText(/It is not known/);
  await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Case in/ }), CASE.id);
  await waitFor(() => { expect(screen.queryByText(/It is not known/)).toBeNull(); });
  await click("Inspect");
  await click("Review & Execute");
  await userEvent.selectOptions(await screen.findByRole("combobox", { name: /^Case in/ }), EMPTY_CASE.id);
  expect(await screen.findByText(/It is not known/)).toBeTruthy();
  const proposal = await form("New proposal");
  expect(proposal.getByRole<HTMLTextAreaElement>("textbox").value).toBe(WORDS);
  expect(proposal.getByRole<HTMLSelectElement>("combobox", { name: /Angle of attack/ }).selectedOptions[0]?.textContent).toBe("5°");
  expect(writes).toHaveLength(1);
});

test("an answer that arrives after going elsewhere changes no selection", async () => {
  const { answers } = open(atEmptyCase);
  const answer = later();
  answers["POST /proposals"] = answer.answer;
  await userEvent.click((await propose()).getByRole("button", { name: "Save as draft" }));
  await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Case in/ }), CASE.id);
  const before = query();
  add(answers, proposalsOf(EMPTY_CASE.id), RECORDED);
  answer.send(RECORDED, 201);
  await (await region("Proposals")).findAllByRole("row");
  expect(query()).toEqual(before);
  expect(screen.queryByText(RECORDED.id)).toBeNull();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: /^Case in/ }), EMPTY_CASE.id);
  expect(await screen.findByText(/A draft was recorded/)).toBeTruthy();
});

test("nothing can be sent until the records were read again after the last outcome", async () => {
  const { answers } = open(atEmptyCase);
  answers["POST /proposals"] = { status: 201, body: RECORDED };
  const proposal = await propose();
  const reading = later();
  answers[proposalsOf(EMPTY_CASE.id)] = reading.answer;
  await userEvent.click(proposal.getByRole("button", { name: "Save as draft" }));
  expect(await screen.findByText(/A draft was recorded/)).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save as draft" }).disabled).toBe(true);
  reading.send({ items: [RECORDED], total: 1 });
  await waitFor(() => {
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save as draft" }).disabled).toBe(false);
  });
});

test("records with the same name can be told apart", async () => {
  const answers = withWorkflow();
  add(answers, PROJECTS, { ...PROJECT, id: "44444444-4444-4444-8444-444444444444" });
  open(address(), answers);
  const names = within(await screen.findByRole("combobox", { name: "Project" })).getAllByRole("option").map((o) => o.textContent);
  expect(names).toContain(`${PROJECT.name} (${PROJECT.id.slice(0, 8)})`);
  expect(names).toContain(`${PROJECT.name} (44444444)`);
});

test.each([
  ["a selected proposal", address({ project: PROJECT.id, workflow_case: CASE.id, proposal: APPROVED.id }), false],
  ["problems and an unknown outcome", atEmptyCase, true],
])("no accessibility violations, %s", async (_, search, lost) => {
  const { answers } = open(search);
  await screen.findByText("API ready");
  if (lost) {
    answers["POST /proposals"] = "offline";
    await userEvent.click((await propose()).getByRole("button", { name: "Save as draft" }));
    await screen.findByText(/do not have it/);
    const project = await unfold("Project");
    await userEvent.click(project.getByRole("button", { name: "Create project" }));
  } else {
    await region("Selected proposal");
  }
  await waitFor(() => { expect(screen.queryAllByText(/^(Loading|Reading)/)).toHaveLength(0); });
  const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ""}`)).toEqual([]);
});

test("the recorded answer to a repeated key is the first one", () => {
  expect(bodyOf("projectReplayed")).toEqual(bodyOf("project"));
});
