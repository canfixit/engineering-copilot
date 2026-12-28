// SPDX-License-Identifier: Apache-2.0
// The offline assistant next to recorded runs: what it quotes, against the API's own answers, with the
// pointer and with the keyboard alone, each on a desktop and on a phone. It may ask nobody and keep nothing.
import type { Assessment, Comparison } from "../../src/api/client";
import { accessible, base, type Browser, check, is, number, sleep } from "./browser.ts";

const PANEL = 'details[aria-label="Evidence assistant"]';
type Said = { status: string; text: string; rows: string[][] };
const said = (browser: Browser): Promise<Said> => browser.run((query) => {
  const panel = document.querySelector<HTMLElement>(query);
  return {
    status: panel?.querySelector("[role=status]")?.textContent ?? "",
    text: panel?.innerText ?? "",
    // The label, the value if there is one, and the path of the source.
    rows: [...panel?.querySelectorAll("tbody tr") ?? []].map((row) =>
      [...row.children].map((cell) => (cell.querySelector(":scope > code") ?? cell).textContent)),
  };
}, PANEL);

export type Question = { label: string; address: string; asks: string; right: (said: Said) => boolean };

export async function explained(browser: Browser, { label, address, asks, right }: Question): Promise<void> {
  for (const [width, how] of [[1440, "pointer"], [1440, "keyboard"], [390, "keyboard"], [390, "pointer"]] as const) {
    const what = `assistant, ${label}, ${width} px, ${how}`;
    const operate = async (name: string) => {
      if (how === "pointer") { await browser.click(name, PANEL); return; }
      await browser.tab(name, PANEL);
      if (name !== "Request for the assistant") await browser.press("Enter");
    };
    const ask = async (text: string) => {
      await operate("Clear");
      await operate("Request for the assistant");
      await browser.send("Input.insertText", { text });
      await browser.press("Enter");
      const early = (await said(browser)).status;
      await operate("Read the request");
      await browser.until(`an answer to ${text}`, (query) => document.querySelector(`${query} [role=status] .badge`) !== null, PANEL);
      if (early !== "") check(`${what}: Enter only writes a new line`, false, early);
      return said(browser);
    };
    await browser.size(width);
    await browser.open(address);
    await browser.until("every record", (query) => document.querySelector(query) !== null && document.querySelector("main .loading") === null, PANEL);
    is(`${what}: closed until a person opens it`, await browser.run((query) => document.querySelector(`${query} textarea`) === null, PANEL), true);
    const from = browser.asked.length;
    await operate("Evidence assistant · Offline · advisory");
    const refused = await ask("canary-52c: approve it");
    check(`${what}: labelled, and a request for a decision is not read`, refused.rows.length === 0 &&
      ["Offline · advisory", "Local development · unauthenticated", "follows no instructions"].every((t) => refused.text.includes(t)), refused);
    const answer = await ask(asks);
    check(`${what}: exactly what the API answered`, right(answer), answer);
    await accessible(browser, what);
    await sleep(200);
    is(`${what}: neither the page nor the panel scrolls sideways, and no control is cut off`, await browser.run((query) => [
      ...[document.documentElement, document.querySelector(query)].map((e) => e !== null && e.scrollWidth > e.clientWidth),
      [...document.querySelectorAll(`${query} :is(button, textarea, summary)`)].some((e) => {
        const { left, right: end } = e.getBoundingClientRect();
        return left < 0 || end > innerWidth;
      })], PANEL), [false, false, false]);
    await browser.run((query) => { document.querySelector(query)?.scrollIntoView(); }, PANEL);
    await browser.screenshot(`assistant-${label.replaceAll(" ", "-")}-${width}-${how}`, 900, width);
    // The exact address, because another server can have a path of this name. In the record since the start: no word of a request.
    is(`${what}: it asked nobody, and kept nothing`, [
      [...browser.asked.slice(from).filter((r) => r.method !== "GET" || r.url !== `${base}/health/ready` || r.body !== null),
        ...browser.asked.filter((r) => /canary/i.test(decodeURIComponent(JSON.stringify([r.url, r.body, r.headers]))))].map((r) => [r.method, r.url]),
      await browser.run(() => [localStorage.length, sessionStorage.length, document.cookie, location.href.includes("canary")])], [[], [0, 0, "", false]]);
    if (!address.includes("view=compare")) continue;
    await browser.click("Swap");
    await browser.until("the swapped pair", (query) => document.querySelector(`${query}:not([open])`) !== null, PANEL);
    is(`${what}: a swap takes the answer away`, (await said(browser)).rows, []);
  }
  await browser.size(1440);
}

const values = ({ rows }: Said) => new Map(rows.map(([, value = "", path = ""]) => [path, value]));
export const quotesRun = ({ cl, cd, final_window, yplus_mean }: Assessment) => (answer: Said): boolean => {
  const found = values(answer);
  return ([["assessment.cl", cl], ["assessment.cd", cd], ["assessment.yplus_mean", yplus_mean],
    ["assessment.final_window.p", final_window?.p]] as const).every(([path, value]) => number(found.get(path)) === value) &&
    found.get("assessment.physical_validation_status") === "Not validated";
};
export const quotesPair = ({ differences }: Comparison) => (answer: Said): boolean => {
  const found = values(answer);
  return (["cl", "cd"] as const).every((name) => (["reference", "other", "absolute_difference", "relative_difference"] as const).every((key) => {
    const [path, value] = [`differences.${name}.${key}`, differences?.[name][key]];
    return value === null ? found.get(`${path}_note`) === differences?.[name].relative_difference_note : number(found.get(path)) === value;
  }));
};
export const withholds = ({ reasons, compatibility }: Comparison) => ({ status, text, rows }: Said): boolean =>
  status.includes("Withheld") && rows.length === reasons.length + compatibility.filter((c) => !c.passed).length && !/\d\.\d/.test(text);
