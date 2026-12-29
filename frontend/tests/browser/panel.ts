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
/** In the order of the page, with what the line above the panel then says. */
const ASSISTANTS = { "Offline assistant": "Offline", "Synthetic test": "Synthetic test", "OpenAI rehearsal": "OpenAI rehearsal", "OpenAI assistant": "OpenAI" } as const;
export async function choose(browser: Browser, how: How, name: keyof typeof ASSISTANTS): Promise<void> {
  if (how === "pointer") await browser.click(name, PANEL);
  else {
    // The Tab key reaches the chosen one of a group, and an arrow key the ones next to it.
    const names = Object.keys(ASSISTANTS);
    const now = await browser.run((query) => [...document.querySelectorAll<HTMLInputElement>(`${query} [type=radio]`)].findIndex((one) => one.checked), PANEL);
    await browser.tab(names[now] ?? "", PANEL);
    const steps = names.indexOf(name) - now;
    for (let i = 0; i < Math.abs(steps); i += 1) await browser.press(steps < 0 ? "ArrowUp" : "ArrowDown");
  }
  await browser.until(`the ${name}`, (query, wanted) =>
    document.querySelector(`${query} summary strong`)?.textContent === wanted, PANEL, `${ASSISTANTS[name]} · advisory`);
}
export async function write(browser: Browser, how: How, words: string): Promise<void> {
  await operate(browser, how, "Clear");
  await operate(browser, how, "Request for the assistant", null);
  await browser.send("Input.insertText", { text: words });
}
