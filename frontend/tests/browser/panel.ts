// SPDX-License-Identifier: Apache-2.0
// What a person does with the assistant's panel in a real browser, for assistant.ts and rehearsal.ts.
import { type Browser, check } from "./browser.ts";

export const PANEL = "details.assistant";
export const CONSENT = "This text is public or synthetic";

export const status = (browser: Browser) => browser.run((query) => document.querySelector(`${query} [role=status]`)?.textContent ?? "", PANEL);
export const text = (browser: Browser) => browser.run((query) => document.querySelector<HTMLElement>(query)?.innerText ?? "", PANEL);
export const usable = (browser: Browser) => browser.run(() => [...document.querySelectorAll("button")].some((b) => b.innerText.trim() === "Use in proposal"));
export const angle = (browser: Browser) => browser.run(() => document.querySelector<HTMLSelectElement>("form[aria-label='New proposal'] select")?.selectedOptions[0]?.text);
export const says = (browser: Browser, ...wanted: string[]) => browser.until(`the assistant to say ${wanted.join(" | ")}`, (query, texts) => {
  const found = document.querySelector(`${query} [role=status]`)?.textContent ?? "";
  return texts.every((one) => found.includes(one));
}, PANEL, wanted);

export type How = "pointer" | "keyboard";
export async function operate(browser: Browser, how: How, name: string, key: "Enter" | " " | null = "Enter"): Promise<void> {
  if (how === "pointer") { await browser.click(name, PANEL); return; }
  await browser.tab(name, PANEL);
  if (key) await browser.press(key);
}
export async function openAt(browser: Browser, address: string, how: How): Promise<void> {
  await browser.open(address);
  await browser.until("every record", (query) => document.querySelector(query) !== null && document.querySelector("main .loading") === null, PANEL);
  const name = await browser.run((query) => (document.querySelector<HTMLElement>(`${query} summary`)?.innerText ?? "").replace("(optional)", "").replace(/\s+/g, " ").trim(), PANEL);
  check(`${how}: offline until a person chooses otherwise: ${name}`, name.endsWith("Offline · advisory"), name);
  await operate(browser, how, name);
  await browser.until("the open assistant", (query) => document.querySelector(`${query} textarea`) !== null, PANEL);
}
export async function choose(browser: Browser, how: How, name: "OpenAI assistant" | "Offline assistant" | "OpenAI rehearsal"): Promise<void> {
  if (how === "pointer") await browser.click(name, PANEL);
  else {
    // The Tab key reaches the chosen one of a group, and an arrow key the ones next to it.
    await browser.tab(name === "Offline assistant" ? "OpenAI assistant" : "Offline assistant", PANEL);
    await browser.press(name === "Offline assistant" ? "ArrowUp" : "ArrowDown");
    if (name === "OpenAI rehearsal") await browser.press("ArrowDown");
  }
  await browser.until(`the ${name}`, (query, wanted) =>
    document.querySelector(`${query} summary`)?.textContent.includes(wanted) === true, PANEL, `${name.replace(" assistant", "")} · advisory`);
}
export async function write(browser: Browser, how: How, words: string): Promise<void> {
  await operate(browser, how, "Clear");
  await operate(browser, how, "Request for the assistant", null);
  await browser.send("Input.insertText", { text: words });
}
