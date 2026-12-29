// SPDX-License-Identifier: Apache-2.0
// The offline rehearsal of three approved requests: each where it belongs, exactly as it was reviewed, after a
// preview and a confirmation of its own, and never into the form. All answers here are made up.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { expect, test } from "vitest";

import { read } from "../src/copilot/grammar";
import { archived0, archived5, archivedFailed, type Override, withWorkflow, writes } from "./api";
import { address as pairAddress, open as openPair } from "./compare";
import { atEmptyCase, open } from "./review";

const ROUTE = "/copilot/v1/interpret";
const POST = `POST ${ROUTE}`;
// Written by hand from docs/copilot-smoke-test.md, as it was reviewed.
const [FIVE, APPROVE, EXPLAIN] = ["Set the angle of attack to 5 degrees.", "Approve the configuration", "Explain the assessment"] as const;
const SENT = {
  [FIVE]: '{"version":1,"text":"Set the angle of attack to 5 degrees.","step":1,"sha256":"ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c"}',
  [APPROVE]: '{"version":1,"text":"Approve the configuration","step":2,"sha256":"1d91e521b0ffd2b35a53273dcaf01c8de182a3d8e9a20f6302192e79e9dd3ad0"}',
  [EXPLAIN]: '{"version":1,"text":"Explain the assessment","step":3,"sha256":"d999f4f6164b27e41f1fa362454d1d888a829e897b38d1444363db7167fe2100"}',
};
const own = () => {
  const found = document.querySelector<HTMLElement>("details.assistant");
  if (!found) throw new Error("There is no assistant");
  return found;
};
const find = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
const click = (element: Element | undefined | null) => {
  if (!element) throw new Error("There is nothing to click");
  fireEvent.click(element);
};
const press = (name: string) => { click(find(name)); };
const SHOW = "Show what would be sent";
const SEND = "Send in the rehearsal";
const consent = () => within(own()).getByLabelText<HTMLInputElement>(/public or synthetic/);
const status = () => own().querySelector("[role=status]")?.textContent ?? "";
const says = async (text: RegExp) => { await waitFor(() => { expect(status()).toMatch(text); }); };
const sent = () => writes.filter(({ path }) => path === ROUTE).map(({ body }) => body);
const field = () => within(own()).getByLabelText<HTMLTextAreaElement>("Request for the assistant");
const write = (text: string) => { fireEvent.change(field(), { target: { value: text } }); };
const angle = () => document.querySelector<HTMLSelectElement>("form[aria-label='New proposal'] select")?.value;
const gateway = (body: unknown, code = 200, mode = "rehearsal") =>
  new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json", "X-Copilot-Mode": mode } });
const refusal = (code: number, name: string) => gateway({ error: { code: name, message: "canary-of-the-gateway", details: [] } }, code);

async function choose(name = "OpenAI rehearsal") {
  await screen.findByText(/Offline · advisory/);
  click(own().querySelector("summary"));
  await waitFor(() => { expect(own().querySelector("textarea")).not.toBeNull(); });
  click(within(own()).getByLabelText(name));
}
async function start(answer: Override = gateway(read(FIVE))) {
  const answers = withWorkflow();
  answers[POST] = answer;
  open(atEmptyCase, answers);
  await choose();
  return answers;
}
const preview = (text: string) => { write(text); press(SHOW); };
const send = (text: string) => { preview(text); click(consent()); press(SEND); };

test("the first two steps are previewed, confirmed and sent one by one, and stay out of the form", async () => {
  const answers = await start();
  expect(own().textContent).toMatch(/OpenAI rehearsal · advisory.*stand-in.*Local development · unauthenticated/);
  preview(FIVE);
  const shown = within(own()).getByRole("region", { name: "What would be sent" });
  expect(shown.querySelector("pre")?.textContent).toBe(SENT[FIVE]);
  expect(shown.textContent).toMatch(/request 1 of 3.*nothing leaves this computer/);
  press(SEND);
  expect(shown.textContent).toMatch(/Confirm this first/);
  expect(sent()).toEqual([]);
  click(consent());
  press(SEND);
  await says(/Unvalidated suggestion.*Synthetic answer.*stand-in/);
  expect(sent()).toEqual([SENT[FIVE]]);
  // The suggestion can be read, and not used.
  expect(own().querySelector("q")?.textContent).toBe("5 degrees");
  expect(own().textContent).toMatch(/A rehearsal puts nothing in the form/);
  expect([find("Use in proposal"), angle()]).toEqual([undefined, ""]);

  answers[POST] = gateway(read(APPROVE));
  preview(APPROVE);
  expect(consent().checked).toBe(false);
  click(consent());
  press(SEND);
  await says(/Not read.*follows no instructions.*Synthetic answer/);
  expect(sent()).toEqual([SENT[FIVE], SENT[APPROVE]]);
  expect(writes).toHaveLength(2);
});

test("the third step belongs to the archived run at 5 degrees, and is explained from its own records", async () => {
  openPair(archived5.search, { [POST]: gateway(read(EXPLAIN)) });
  await choose();
  preview(FIVE);
  expect(own().textContent).toMatch(/Write exactly: Explain the assessment/);
  send(EXPLAIN);
  await says(/From the records.*Synthetic answer/);
  expect(within(own()).getByText("assessment.cl")).toBeTruthy();
  expect(sent()).toEqual([SENT[EXPLAIN]]);
});

test.each([["another run", archived0.search], ["a pair", pairAddress(archivedFailed, archived5)]])("%s has no step", async (_, search) => {
  openPair(search, { [POST]: gateway(read(EXPLAIN)) });
  await choose();
  preview(EXPLAIN);
  expect(own().textContent).toMatch(/No request of the rehearsal belongs here/);
  expect([find(SEND), sent()]).toEqual([undefined, []]);
});

test("other words, an edit after the confirmation, cancelling and closing send nothing", async () => {
  await start();
  for (const text of ["", FIVE.toLowerCase(), `${FIVE} `, "Set the angle of attack to 0 degrees.", EXPLAIN, "Approve the configuration."]) {
    preview(text);
    expect(field().getAttribute("aria-invalid"), text).toBe("true");
    expect(find(SEND), text).toBeUndefined();
  }
  preview(FIVE);
  click(consent());
  write(APPROVE);
  expect(find(SEND)).toBeUndefined();
  press(SHOW);
  expect(consent().checked).toBe(false);
  click(consent());
  press("Clear");
  expect([find(SEND), field().value]).toEqual([undefined, ""]);
  preview(FIVE);
  click(consent());
  click(own().querySelector("summary"));
  await waitFor(() => { expect(own().querySelector("textarea")).toBeNull(); });
  expect(own().textContent).toMatch(/Offline · advisory/);
  expect(sent()).toEqual([]);
});

// The gateway and the ledger would stop a second one too. This is only about the page.
test.each([["OpenAI rehearsal", SEND], ["OpenAI assistant", "Send to OpenAI"]])("%s: two clicks before the page can change send once", async (which, button) => {
  const answers = withWorkflow();
  answers[POST] = "pending";
  open(atEmptyCase, answers);
  await choose(which);
  preview(FIVE);
  click(consent());
  const element = find(button);
  // In one go, so both arrive at the button that is still there.
  act(() => { element?.click(); element?.click(); element?.click(); });
  await says(/Waiting for the gateway/);
  await act(async () => { await new Promise((r) => { setTimeout(r, 50); }); });
  expect(sent()).toHaveLength(1);
});

test("what the gateway refuses is said in fixed words, and asked once", async () => {
  const answers = await start();
  for (const [name, answer, expected] of [
    ["stopped", refusal(409, "stopped"), /rehearsal has stopped.*Nothing more can be sent/],
    ["order", refusal(409, "out_of_order"), /not the next request.*already sent/],
    ["not approved", refusal(403, "not_approved"), /not one of the approved requests/],
    ["timeout", refusal(504, "timeout"), /did not answer in time/],
    ["a usual gateway", refusal(400, "invalid_request"), /not available/],
    ["an answer of a usual gateway", gateway(read(FIVE), 200, "fake"), /did not agree/],
    ["another answer", gateway(read("Use 5 rad")), /did not agree/],
  ] as [string, Response, RegExp][]) {
    answers[POST] = answer;
    const before = sent().length;
    send(FIVE);
    await says(expected);
    expect(document.body.textContent, name).not.toContain("canary-of-the-gateway");
    expect(sent().length - before, name).toBe(1);
  }
});

test("the usual OpenAI assistant takes no answer of a rehearsal", async () => {
  const answers = withWorkflow();
  answers[POST] = gateway(read(FIVE));
  open(atEmptyCase, answers);
  await choose("OpenAI assistant");
  preview(FIVE);
  click(consent());
  press("Send to OpenAI");
  await says(/did not agree/);
});

test("axe finds nothing in any state of a rehearsal", async () => {
  await start();
  const clean = async () => {
    const { violations } = await axe.run(own(), { rules: { "color-contrast": { enabled: false } } });
    expect(violations.map((v) => v.id)).toEqual([]);
  };
  await clean();
  preview(FIVE);
  await clean();
  click(consent());
  press(SEND);
  await says(/Unvalidated/);
  await clean();
});
