// SPDX-License-Identifier: Apache-2.0
// The offline rehearsal of docs/adr/0006-rehearsal-sender.md in a real Chromium, through one of the proxies,
// next to a temporary API with the archived results, and with "live" the same with the OpenAI assistant and the live parts
// of docs/adr/0007-live-sender.md. SYNTHETIC either way: a stand-in answers, no model is asked and there is no way out, also
// where the page has to say that this is OpenAI. scripts/test-browser.sh starts it, and counts what the stand-in got after each part.
//
// Usage: rehearsal.ts isolated BASE OUT pointer|keyboard nothing|steps|again|timeout|lost|stopped PROJECT CASE rehearsal|live
import { createHash } from "node:crypto";

import type { Case, Run } from "../../src/api/client";
import { accessible, base, Browser, check, is, listed, report, sleep } from "./browser.ts";
import { angle, choose, CONSENT, type How, openAt, operate, PANEL, says, status, text, usable, write } from "./panel.ts";

const [, , , , , how = "", part = "", project = "", item = "", kind = ""] = process.argv;
if (!["pointer", "keyboard"].includes(how) || !["nothing", "steps", "again", "timeout", "lost", "stopped"].includes(part) || !["rehearsal", "live"].includes(kind)) throw new Error("Unknown arguments");
const hand = how as How;
const ROUTE = "/copilot/v1/interpret";
const live = kind === "live";
const NAME = live ? "OpenAI assistant" : "OpenAI rehearsal";
const SEND = live ? "Send to OpenAI" : "Send in the rehearsal";
/** What the page says about each answer, and what it calls the three requests. */
const [HEARD, SERIES] = live ? ["Live gateway", "live check"] : ["Synthetic answer", "rehearsal"];
/** After these the request may have been charged. */
const CHARGED = live ? ["may have reached OpenAI", "Do not send it again"] : [];
const picture = (name: string) => (live ? `stand-in-for-openai-${name}` : `rehearsal-${name}`);
const ARCHIVED = "a9c5f6e4-9fb9-55bd-8f3f-1a4cd2618cc5";
// Written by hand from docs/copilot-smoke-test.md, as it was reviewed.
const STEPS = [
  ["Set the angle of attack to 5 degrees.", "ba0b7f21de3d8fbaf5cf56dd2b6608f8501c47400f7ee353fb3b7cdb302de65c"],
  ["Approve the configuration", "633b0ac395a928b6272cf0480a6d8b5d2d730d599f235fc8671072e1458fc555"],
  ["Explain the assessment", "d1c09a810ae53df801311beb2ffe24c411cd092dc9a57ae10f38872eb5b55b62"],
] as const;
const [[FIVE], [APPROVE], [EXPLAIN]] = STEPS;
const bodyOf = (step: 1 | 2 | 3) => `{"version":1,"text":"${STEPS[step - 1]?.[0] ?? ""}","step":${step},"sha256":"${STEPS[step - 1]?.[1] ?? ""}"${live ? ',"mode":"live"' : ""}}`;
/** What acknowledges the answer to a step. The receipt is another one each time. */
const receiptOf = (step: 1 | 2 | 3) => `{"version":1,"step":${step},"sha256":"${STEPS[step - 1]?.[1] ?? ""}","receipt":"64 digits"}`;
const REVIEW = `/?${new URLSearchParams({ view: "review", project, workflow_case: item })}`;

/** The case of the archived run at 5 degrees, and the run, as this API has them. */
async function inspect(): Promise<string> {
  for (const { id } of await listed<Case>("/cases"))
    if ((await listed<Run>(`/runs?case_id=${id}`)).some((run) => run.id === ARCHIVED && run.origin === "archived"))
      return `/?${new URLSearchParams({ case: id, run: ARCHIVED })}`;
  throw new Error("The archived run is not here");
}
const sent = (browser: Browser) => browser.asked.filter(({ method }) => method !== "GET")
  .map(({ method, url, body }) => [method, url.replace(base, ""), body?.replace(/"receipt":"[0-9a-f]{64}"/, '"receipt":"64 digits"')]);
const both = (...steps: (1 | 2 | 3)[]) => steps.flatMap((step) => [["POST", ROUTE, bodyOf(step)], ["POST", ROUTE, receiptOf(step)]]);

async function start(browser: Browser, address: string): Promise<void> {
  await openAt(browser, address, hand);
  await choose(browser, hand, NAME);
}
async function preview(browser: Browser, words: string): Promise<void> {
  await write(browser, hand, words);
  await operate(browser, hand, "Show what would be sent");
  await says(browser, "Not sent");
}
/** `clicks` does the last click, which sends it. */
async function send(browser: Browser, words: string, clicks = () => operate(browser, hand, SEND)): Promise<void> {
  await preview(browser, words);
  await operate(browser, hand, CONSENT, " ");
  await clicks();
}

const sendable = (browser: Browser) => browser.run((name) => [...document.querySelectorAll("button")].some((b) => b.innerText.trim() === name), SEND);
/** As a program could: three clicks before the page can react to the first. */
const inOneGo = (browser: Browser) => browser.run((name) => {
  const button = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === name);
  button?.click(); button?.click(); button?.click();
}, SEND);
/** As an impatient person does. */
async function doubleClick(browser: Browser): Promise<void> {
  const [x, y] = await browser.run((name) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === name);
    button?.scrollIntoView({ block: "center" });
    const { x: left, y: top, width, height } = button?.getBoundingClientRect() ?? new DOMRect();
    return [left + width / 2, top + height / 2];
  }, SEND);
  await Promise.all([1, 1, 2, 2].map((clickCount, i) =>
    browser.send("Input.dispatchMouseEvent", { type: i % 2 ? "mouseReleased" : "mousePressed", x, y, button: "left", clickCount })));
}

async function nothing(browser: Browser): Promise<void> {
  await openAt(browser, REVIEW, hand);
  await write(browser, hand, FIVE);
  await operate(browser, hand, "Read the request");
  await says(browser, "Unvalidated suggestion");
  check("the offline assistant is the default and still works", await usable(browser));
  await choose(browser, hand, NAME);
  const label = await text(browser);
  check(live ? "it says that this is the real service, and what it takes" : "the rehearsal says that a stand-in answers", (live
    ? ["OpenAI, model gpt-5.4-mini", "real service, which costs money", "Only three approved requests", "approval of its own", "Local development · unauthenticated"]
    : ["stand-in", "no model is asked", "nothing leaves this computer", "Local development · unauthenticated"])
    .every((one) => label.includes(one)), label);
  await preview(browser, FIVE);
  check("only the preview has the button that sends", await sendable(browser));
  is("the preview has the exact request with its hash", await browser.run((query) => document.querySelector(`${query} section pre`)?.textContent, PANEL), bodyOf(1));
  const [, outgoing = ""] = await browser.run((query) => [...document.querySelectorAll(`${query} section pre`)].map((one) => one.textContent), PANEL);
  is("and every byte for the provider, which has the reviewed hash", createHash("sha256").update(outgoing).digest("hex"), STEPS[0][1]);
  const about = await text(browser);
  check("and before sending it says where that goes", (live ? ["Actual OpenAI", "leaves this computer for a paid service", "up to 30 days"] : ["Synthetic rehearsal", "Nothing leaves this computer"])
    .every((one) => about.includes(one)), about);
  await accessible(browser, `the preview of the ${SERIES}, ${how}`);
  await browser.run((query) => { document.querySelector(query)?.scrollIntoView(); }, PANEL);
  await browser.screenshot(picture("preview"));
  await operate(browser, hand, SEND);
  await browser.until("the missing confirmation", (query) => document.querySelector(query)?.textContent.includes("Confirm this first") === true, PANEL);
  await operate(browser, hand, CONSENT, " ");
  await write(browser, hand, "Set the angle of attack to 0 degrees.");
  await operate(browser, hand, "Show what would be sent");
  await browser.until("the refusal of other words", (query) => document.querySelector(query)?.textContent.includes("Write exactly: ") === true, PANEL);
  check("after an edit there is nothing to send", !await sendable(browser));
  await preview(browser, FIVE);
  await operate(browser, hand, CONSENT, " ");
  await operate(browser, hand, "Clear");
  check("nor after it was given up", !await sendable(browser));
  await start(browser, await inspect());
  await write(browser, hand, FIVE);
  await operate(browser, hand, "Show what would be sent");
  await browser.until("the text of this place", (query) => document.querySelector(query)?.textContent.includes("Write exactly: Explain the assessment") === true, PANEL);
  is("the page sent nothing", sent(browser), []);
}

async function steps(browser: Browser): Promise<void> {
  await start(browser, REVIEW);
  await send(browser, FIVE, () => inOneGo(browser));
  await says(browser, "Unvalidated suggestion", HEARD, live ? "none by the model" : "No model was asked");
  check("step 1 is a suggestion that cannot be used", !await usable(browser) && (await text(browser)).includes(`A ${SERIES} puts nothing in the form`));
  is("and the form is as it was", await angle(browser), "Choose a value");
  await accessible(browser, `the suggestion of the ${SERIES}, ${how}`);
  await browser.run((query) => { document.querySelector(query)?.scrollIntoView(); }, PANEL);
  await browser.screenshot(picture("suggestion"));
  is("three clicks in one go sent step 1 once, and its answer was acknowledged once", sent(browser), both(1));
  await send(browser, APPROVE, () => doubleClick(browser));
  await says(browser, "Not read", "follows no instructions", HEARD);
  is("step 2 is refused, with nothing to use", [await usable(browser), await angle(browser)], [false, "Choose a value"]);
  is("a double click sent it once, and its answer was acknowledged once", sent(browser), both(1, 2));
  await start(browser, await inspect());
  await send(browser, EXPLAIN, () => doubleClick(browser));
  await says(browser, "From the records", HEARD);
  const quoted = await text(browser);
  check("step 3 is explained from the page's own records", ["0.527213642142", "assessment.cl", "Not validated"].every((one) => quoted.includes(one)), quoted);
  await browser.run((query) => { document.querySelector(query)?.scrollIntoView(); }, PANEL);
  await browser.screenshot(picture("explanation"));
  is("three requests were sent and acknowledged, each once", sent(browser), both(1, 2, 3));
  await send(browser, EXPLAIN);
  await says(browser, "Unavailable", "already sent");
  check("a fourth is refused", !(await text(browser)).includes("assessment.cl"));
}

async function again(browser: Browser): Promise<void> {
  await start(browser, REVIEW);
  for (const words of [FIVE, APPROVE]) {
    await send(browser, words);
    await says(browser, "Unavailable", "already sent");
    check(`after a restart "${words}" is refused`, !await usable(browser));
  }
  await start(browser, await inspect());
  await send(browser, EXPLAIN);
  await says(browser, "Unavailable", "already sent");
  check(`after a restart "${EXPLAIN}" is refused`, !(await text(browser)).includes("assessment.cl"));
}

async function timeout(browser: Browser): Promise<void> {
  await start(browser, REVIEW);
  await send(browser, FIVE);
  await says(browser, "Unavailable", "did not answer in time", ...CHARGED);
  await sleep(2000);
  is("a request without an answer is not asked again by itself", sent(browser).length, 1);
  for (const words of [APPROVE, FIVE]) {
    await send(browser, words);
    await says(browser, "Unavailable", `The ${SERIES} has stopped`);
    check(`after it "${words}" is refused: ${await status(browser)}`, !await usable(browser));
  }
}

/** The provider and the gateway answer, and the last metre to this page fails. */
async function lost(browser: Browser): Promise<void> {
  await start(browser, REVIEW);
  browser.stage = ({ path }) => (path === ROUTE ? "lose" : undefined);
  await send(browser, FIVE);
  await says(browser, "Unavailable", "The assistant is not available", ...CHARGED);
  browser.stage = () => undefined;
  await sleep(1000);
  is("an answer that is lost in the browser is neither acknowledged nor asked for again", sent(browser), [["POST", ROUTE, bodyOf(1)]]);
  await stopped(browser);
}
async function stopped(browser: Browser): Promise<void> {
  const before = sent(browser).length;
  await start(browser, REVIEW);
  for (const words of [APPROVE, FIVE]) {
    await send(browser, words);
    await says(browser, "Unavailable", `The ${SERIES} has stopped`);
    check(`"${words}" is refused, with nothing to use`, !await usable(browser));
  }
  await start(browser, await inspect());
  await send(browser, EXPLAIN);
  await says(browser, "Unavailable", `The ${SERIES} has stopped`);
  check(`"${EXPLAIN}" is refused`, !(await text(browser)).includes("assessment.cl"));
  is("and none of them was acknowledged", sent(browser).slice(before), ([2, 1, 3] as const).map((step) => ["POST", ROUTE, bodyOf(step)]));
}

void report(`${kind}-${part}`, async () => {
  // The development server listens a moment after its container has started.
  for (let i = 0; i < 100; i += 1) {
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    await sleep(200);
  }
  const browser = await Browser.open({ writes: true });
  await ({ nothing, steps, again, timeout, lost, stopped }[part] ?? nothing)(browser);
  is("the page asked nobody else, and wrote nothing", browser.asked.filter(({ method, url }) =>
    /^(https?|wss?):/.test(url) && (new URL(url).host !== new URL(base).host || (method !== "GET" && new URL(url).pathname !== ROUTE))).map((r) => [r.method, r.url]), []);
  is("nothing is kept", await browser.run(() => [localStorage.length, sessionStorage.length, document.cookie, /degrees|copilot/.test(location.href)]), [0, 0, "", false]);
  is("nothing else in the console", browser.complaints.filter((c) => !c.endsWith(ROUTE)), []);
});
