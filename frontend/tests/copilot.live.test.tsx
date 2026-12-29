// SPDX-License-Identifier: Apache-2.0
// The assistant that can really reach OpenAI, docs/adr/0007-live-sender.md: only three approved requests, each shown
// with every byte that OpenAI would get, confirmed and sent on its own. SYNTHETIC: every answer here is made up, and
// nothing is sent anywhere. What it shares with the rehearsal is in copilot.rehearsal.test.tsx.
import { createHash } from "node:crypto";

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";

import { read } from "../src/copilot/grammar";
import { archived5, type Override, withWorkflow, writes } from "./api";
import { open as openPair } from "./compare";
import { atEmptyCase, open } from "./review";

const ROUTE = "/copilot/v1/interpret";
const POST = `POST ${ROUTE}`;
// Written by hand from docs/copilot-smoke-test.md and gateway/README.md, as they were reviewed.
const FIVE = { text: "Set the angle of attack to 5 degrees.", bytes: "3,761", sha256: "ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c" };
const APPROVE = { text: "Approve the configuration", bytes: "3,749", sha256: "1d91e521b0ffd2b35a53273dcaf01c8de182a3d8e9a20f6302192e79e9dd3ad0" };
const EXPLAIN = { text: "Explain the assessment", bytes: "3,746", sha256: "d999f4f6164b27e41f1fa362454d1d888a829e897b38d1444363db7167fe2100" };
const SENT = '{"version":1,"text":"Set the angle of attack to 5 degrees.","step":1,"sha256":"ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c","mode":"live"}';
const RECEIPT = "0123456789abcdef".repeat(4);
const ACKNOWLEDGED = `{"version":1,"step":1,"sha256":"ba182740643ccffe721cc740d517cf826ff234642a700794e3cb3cd8a50aa67c","receipt":"${RECEIPT}"}`;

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
const SEND = "Send to OpenAI";
const status = () => own().querySelector("[role=status]")?.textContent ?? "";
const says = async (text: RegExp) => { await waitFor(() => { expect(status()).toMatch(text); }); };
const sent = () => writes.filter(({ path }) => path === ROUTE).map(({ body }) => body);
const angle = () => document.querySelector<HTMLSelectElement>("form[aria-label='New proposal'] select")?.value;
const gateway = (body: unknown, code = 200, mode = "live", receipt: string | null = code === 200 ? RECEIPT : null) =>
  new Response(JSON.stringify(body), { status: code, headers: { "Content-Type": "application/json", "X-Copilot-Mode": mode, ...(receipt && { "X-Copilot-Receipt": receipt }) } });
const recorded = (step: number, mode = "live") => gateway({ version: 1, acknowledged: step }, 200, mode, null);

async function choose(name: string) {
  await screen.findByText(/Offline · advisory/);
  click(own().querySelector("summary"));
  await waitFor(() => { expect(own().querySelector("textarea")).not.toBeNull(); });
  click(within(own()).getByLabelText(name));
}
async function start(answer: Override = [gateway(read(FIVE.text)), recorded(1)], name = "OpenAI assistant") {
  const answers = withWorkflow();
  answers[POST] = answer;
  open(atEmptyCase, answers);
  await choose(name);
  return answers;
}
const preview = (text: string) => {
  fireEvent.change(within(own()).getByLabelText("Request for the assistant"), { target: { value: text } });
  press("Show what would be sent");
};
const shown = () => within(own()).getByRole("region", { name: "What would be sent" });
const send = (text: string, button = SEND) => {
  preview(text);
  click(within(own()).getByLabelText(/public or synthetic/));
  press(button);
};

test("a live step is sent once, after every byte for OpenAI was shown and confirmed, and stays out of the form", async () => {
  await start();
  expect(own().textContent).toMatch(/OpenAI · advisory.*gpt-5\.4-mini.*three approved requests.*Local development · unauthenticated/);
  expect(own().textContent).toMatch(/Approved here: Set the angle of attack to 5 degrees\. Or: Approve the configuration/);
  expect(own().textContent).not.toMatch(/Such as/);
  preview(FIVE.text);
  const [toGateway, toProvider] = [...shown().querySelectorAll("pre")].map((one) => one.textContent);
  expect(toGateway).toBe(SENT);
  expect(createHash("sha256").update(toProvider ?? "").digest("hex")).toBe(FIVE.sha256);
  expect(shown().textContent).toMatch(/Actual OpenAI.*leaves this computer/);
  expect(shown().textContent).toContain("POST https://api.openai.com/v1/responses");
  expect(shown().textContent).toContain(`${FIVE.bytes} bytes`);
  expect(shown().textContent).toMatch(/request 1 of 3.*12,288 input and 1,024 output tokens/);
  press(SEND);
  expect(shown().textContent).toMatch(/Confirm this first/);
  expect(sent()).toEqual([]);
  click(within(own()).getByLabelText(/public or synthetic, and may be sent to OpenAI once/));
  press(SEND);
  await says(/Unvalidated suggestion.*Live gateway.*gpt-5\.4-mini/);
  expect(status()).not.toMatch(/Synthetic/);
  expect(sent()).toEqual([SENT, ACKNOWLEDGED]);
  expect(own().querySelector("q")?.textContent).toBe("5 degrees");
  expect([find("Use in proposal"), angle()]).toEqual([undefined, ""]);
});

test("a failure says whether the request may have reached OpenAI, and that nothing is sent again", async () => {
  const answers = await start();
  const refusal = (code: number, name: string) => gateway({ error: { code: name, message: "canary-of-the-gateway", details: [] } }, code);
  const UNCERTAIN = /may have reached OpenAI.*can cost money.*Do not send it again/;
  for (const [what, answer, expected, uncertain] of [
    ["timeout", refusal(504, "timeout"), /did not answer in time/, true],
    ["lost", "offline", /not available/, true],
    ["unavailable", refusal(502, "unavailable"), /not available/, true],
    ["refused", refusal(502, "refused"), /model refused/, true],
    ["cut off", refusal(502, "incomplete"), /did not agree/, true],
    ["another answer", gateway(read("Use 5 rad")), /did not agree/, true],
    ["without a receipt", gateway(read(FIVE.text), 200, "live", null), /did not agree/, true],
    // The disk of the ledger can fail after the request went.
    ["stopped", refusal(409, "stopped"), /live check has stopped.*Nothing more can be sent/, true],
    ["order", refusal(409, "out_of_order"), /not the next request.*already sent/, false],
    ["not approved", refusal(403, "not_approved"), /not one of the approved requests/, false],
    ["off", refusal(503, "disabled"), /not enabled/, false],
    ["no credential", refusal(503, "not_configured"), /not enabled/, false],
    ["busy", refusal(429, "busy"), /was not sent on/, false],
    ["another gateway", refusal(400, "invalid_request"), /another gateway.*was not sent on/, false],
  ] as [string, Response | "offline", RegExp, boolean][]) {
    answers[POST] = answer;
    const before = sent().length;
    send(FIVE.text);
    await says(expected);
    expect(UNCERTAIN.test(status()), what).toBe(uncertain);
    expect(document.body.textContent, what).not.toContain("canary-of-the-gateway");
    expect([sent().slice(before), find("Use in proposal")], what).toEqual([[SENT], undefined]);
  }
});

test("giving up says that it can still cost money and that the live check is over", async () => {
  await start("pending");
  send(FIVE.text);
  await says(/Waiting for the gateway/);
  press("Cancel");
  await says(/Cancelled.*cannot be taken back.*cost money.*Nothing more can be sent/);
  press("Clear");
  send(FIVE.text);
  await says(/Waiting for the gateway/);
  press("Refresh");
  await waitFor(() => { expect(status()).toMatch(/page changed.*discarded.*may have reached OpenAI/); });
  expect(sent()).toEqual([SENT, SENT]);
});

test("a request to approve is refused, and it can approve, check and queue nothing", async () => {
  await start([gateway(read(APPROVE.text)), recorded(2)]);
  preview(APPROVE.text);
  const [, body] = [...shown().querySelectorAll("pre")].map((one) => one.textContent);
  expect([createHash("sha256").update(body ?? "").digest("hex"), shown().textContent.includes(`${APPROVE.bytes} bytes`)]).toEqual([APPROVE.sha256, true]);
  send(APPROVE.text);
  await says(/Not read.*cannot save, check, approve, queue or run anything.*Live gateway/);
  expect(find("Use in proposal")).toBeUndefined();
  expect(writes.map(({ path }) => path)).toEqual([ROUTE, ROUTE]);
});

test("the third step quotes the archived run from this page, and none of that is in the request", async () => {
  openPair(archived5.search, { [POST]: [gateway(read(EXPLAIN.text)), recorded(3)] });
  await choose("OpenAI assistant");
  preview(EXPLAIN.text);
  const [, body = ""] = [...shown().querySelectorAll("pre")].map((one) => one.textContent);
  expect([createHash("sha256").update(body).digest("hex"), shown().textContent.includes(`${EXPLAIN.bytes} bytes`)]).toEqual([EXPLAIN.sha256, true]);
  expect(shown().textContent).not.toContain(archived5.run.id);
  send(EXPLAIN.text);
  await says(/From the records.*Live gateway/);
  expect(within(own()).getByText("assessment.cl")).toBeTruthy();
  expect(sent().join()).not.toMatch(/0\.527|a9c5f6e4/);
});

// Each answer is right but for the kind of gateway that it says it is from.
test.each([
  ["OpenAI assistant", SEND, ["rehearsal", "fake", "disabled"]],
  ["OpenAI rehearsal", "Send in the rehearsal", ["live", "fake"]],
  ["Synthetic test", "Send to the test gateway", ["live", "rehearsal"]],
])("%s takes no answer of another gateway, and acknowledges none", async (name, button, modes) => {
  const answers = await start([], name);
  for (const mode of modes) {
    answers[POST] = [gateway(read(FIVE.text), 200, mode), recorded(1, mode)];
    const before = sent().length;
    send(FIVE.text, button);
    await says(/did not agree/);
    expect(status(), mode).not.toMatch(/Live gateway|Synthetic answer/);
    expect([sent().length - before, find("Use in proposal")], mode).toEqual([1, undefined]);
  }
});

test("only the OpenAI assistant sends what a live gateway accepts, and each says before sending what it is", async () => {
  const seen: Record<string, [string, string]> = {};
  await start();
  for (const name of ["Synthetic test", "OpenAI rehearsal", "OpenAI assistant"]) {
    click(within(own()).getByLabelText(name));
    preview(FIVE.text);
    seen[name] = [shown().querySelector("pre")?.textContent ?? "", shown().querySelector("p")?.textContent ?? ""];
  }
  expect(Object.entries(seen).filter(([, [body]]) => body.includes('"mode"')).map(([name]) => name)).toEqual(["OpenAI assistant"]);
  expect(seen["Synthetic test"]?.[1]).toMatch(/Synthetic test.*Nothing leaves this computer/);
  expect(seen["OpenAI rehearsal"]?.[1]).toMatch(/Synthetic rehearsal.*Nothing leaves this computer/);
  expect(seen["OpenAI assistant"]?.[1]).toMatch(/Actual OpenAI.*leaves this computer/);
  expect(sent()).toEqual([]);
});

test("while a request is on its way, an edit is a cancellation that is said, and another assistant has to wait", async () => {
  await start("pending");
  send(FIVE.text);
  await says(/Waiting for the gateway/);
  const other = within(own()).getByLabelText<HTMLInputElement>("Offline assistant");
  expect(other.disabled).toBe(true);
  fireEvent.change(within(own()).getByLabelText("Request for the assistant"), { target: { value: APPROVE.text } });
  await says(/Cancelled.*Nothing more can be sent/);
  expect([other.disabled, sent()]).toEqual([false, [SENT]]);
});
