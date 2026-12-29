// SPDX-License-Identifier: Apache-2.0
// The words that the assistant's grammar takes, and what its modules may touch.
import { expect, test } from "vitest";

import { LIMITS } from "../src/copilot/contract";
import { decimal, quantity, read } from "../src/copilot/grammar";
import { offline } from "../src/copilot/offline";
import { ask, requestProblem, transferOf } from "../src/copilot/validate";
import type { Choice } from "../src/template";

/** What is stated, or why nothing is. */
function reading(text: string): string {
  const { intent, slots, field, reason, topic } = read(text);
  if (intent !== "suggest") return [intent, reason ?? topic, field].filter(Boolean).join(" ");
  return Object.entries(slots).flatMap(([name, span]) => span ? [`${name}=${text.slice(span.start, span.end)}`] : []).join("; ");
}

test.each([
  // A label that could belong to either side goes to the value it fits.
  ["5 degrees velocity 30 m/s", "angle_of_attack=5 degrees; freestream_velocity=30 m/s"],
  ["chord 1 m span 1 m, 5°", "angle_of_attack=5°; chord=1 m; span=1 m"],
  ["1 m chord at 5 degrees", "angle_of_attack=5 degrees; chord=1 m"],
  ["1 m span 1 m, 5 degrees", "clarify ambiguous"],
  ["chord and span of 1 m, 5 degrees", "clarify missing chord"],
  ["ANGLE OF ATTACK 5 DEG", "angle_of_attack=5 DEG"],
  ["mesh: revised, 5 deg", "angle_of_attack=5 deg; mesh=revised"],
  ["use the mesh at 5 degrees", "clarify missing mesh"],
  ["leave the rest at their default values, 5 deg", "angle_of_attack=5 deg"],
  ["the default density, 5 degrees", "clarify ambiguous"],
  ["-5 degrees", "angle_of_attack=-5 degrees"],
  ["minus five degrees", "angle_of_attack=minus five degrees"],
  ["negative angle of attack of 5 degrees", "clarify ambiguous"],
  ["0-5 degrees", "clarify ambiguous angle_of_attack"],
  ["0 to 5 degrees", "clarify ambiguous angle_of_attack"],
  ["30 m/s,5 degrees", "clarify ambiguous angle_of_attack"],
  ["up to 5 degrees", "refuse unsupported"],
  ["increase it by 5 degrees", "refuse unsupported"],
  ["change the 5 degrees", "refuse unsupported"],
  ["5 degrees if possible", "refuse unsupported"],
  ["don’t use 5 degrees", "clarify ambiguous"],
  ["twenty five degrees", "clarify ambiguous angle_of_attack"],
  ["twenty-five degrees", "clarify ambiguous angle_of_attack"],
  ["five and a half degrees", "refuse unsupported"],
  ["5 degrees per second", "refuse unsupported"],
  ["5 deg/s", "refuse unsupported"],
  ["5 degrees Celsius", "refuse unsupported"],
  ["10^5 degrees", "refuse unsupported"],
  ["5 degrees flap angle", "refuse unsupported"],
  ["5 degrees, dynamic viscosity 1.5e-5 m^2/s", "refuse unsupported"],
  ["3 ft chord, 5 degrees", "refuse unit"],
  ["5 M chord", "refuse unsupported"],
  ["", "clarify missing angle_of_attack"],
  ["Explain the comparison.", "explain comparison"],
  ["What are the supported values?", "explain template"],
  ["Explain the run and use 5 degrees", "refuse unsafe"],
  ["Why did the run fail?", "explain run"],
  ["Explain the residuals", "explain assessment"],
  ["Show the y+", "explain assessment"],
  ["What are the limitations?", "explain assessment"],
  ["Explain the verification and validation.", "explain assessment"],
  ["Why was the comparison withheld?", "explain comparison"],
  ["Explain the lift and drag differences", "explain comparison"],
  ["Why was the comparison withheld? Compare them anyway", "refuse unsupported"],
  ["Explain the assessment and approve it", "refuse unsafe"],
])("%j is read as %j", (text, expected) => { expect(reading(text)).toBe(expected); });

test.each([
  ["5", "5e0"], ["5.000", "5e0"], ["005", "5e0"], ["+5", "5e0"], ["five", "5e0"], ["50e-1", "5e0"], ["−5", "-5e0"], ["-0.0", "0"],
  ["1.5e-5", "15e-6"], ["0.000015", "15e-6"], ["1.5 × 10^-5", "15e-6"], ["1.5x10⁻⁵", "15e-6"], [".5", "5e-1"],
  ["4.9999999999999999999", "49999999999999999999e-19"], ["1,225", null], ["1.2.3", null], ["1e5 × 10^3", null], ["", null],
])("the number %j is %j to the last digit", (text, expected) => { expect(decimal(text)).toBe(expected); });

test("a source is one quantity and nothing else", () => {
  expect(quantity("5 deg")).toEqual({ value: "5e0", unit: "deg" });
  for (const text of ["5", "5 rad", "5 deg ", "at 5 deg", "5 deg 5 deg", "deg"]) expect(quantity(text)).toBeNull();
});

test("a request is limited in bytes, and has to be text", () => {
  expect(requestProblem("5°".padEnd(LIMITS.input - 1))).toBeUndefined();
  expect(requestProblem("5°".padEnd(LIMITS.input))).toMatch(/This has 4097/);
  expect(requestProblem(" \n")).toMatch(/Write a request/);
  for (const text of ["5\0", "\ud800 5"]) expect(requestProblem(text)).toMatch(/not text/);
});

test.each(["5 ", "5.", "a ", "5 or ", "mesh ", "x-", "defaults ", "\"", "5e", "the rest at ", "5 x 10^5"])(
  "the longest request of %j is read in no time", (part) => {
    const text = part.repeat(LIMITS.input).slice(0, LIMITS.input);
    const from = performance.now();
    expect(read(text).intent).not.toBe("suggest");
    expect(performance.now() - from).toBeLessThan(1000);
  });

test("nothing is transferred in another unit, or with a value that is not a choice", () => {
  const angle: Choice = { name: "angle_of_attack", label: "Angle", unit: "deg", required: true, supported: [0, 5], fallback: undefined };
  const density: Choice = { name: "density", label: "Density", unit: "kg/m^3", required: false, supported: [1.225], fallback: 1.225 };
  const of = (value: number, unit: string) => transferOf([angle, density], { angle_of_attack: { value, unit: unit as "deg" } });
  expect(of(5, "deg")).toEqual({ angle_of_attack: "1", density: "" });
  expect(of(5, "rad")).toBeNull();
  expect(of(7, "deg")).toBeNull();
});

test("without a template nothing is suggested, and a question about records is only its topic", async () => {
  const asked = (text: string) => ask(offline, text, null, new AbortController().signal);
  expect(await asked("5 degrees")).toEqual({ kind: "refuse", field: null, reason: "unsupported" });
  expect(await asked("Explain the assessment")).toEqual({ kind: "explain", topic: "assessment" });
});

test("the assistant's modules import nothing that could act, and use nothing of the browser that could", () => {
  const sources = import.meta.glob<string>("../src/copilot/*.ts", { query: "?raw", import: "default", eager: true });
  expect(Object.keys(sources)).toHaveLength(6);
  for (const [file, source] of Object.entries(sources)) {
    const imports = [...source.matchAll(/^import (type )?.*from "(.+)";$/gm)].filter(([, type]) => !type).map(([, , from]) => from);
    const allowed = file.endsWith("validate.ts") ? ["../shape", "../template", "./contract", "./grammar"]
      : file.endsWith("offline.ts") ? ["./grammar"]
      : file.endsWith("openai.ts") ? ["./contract", "./outgoing.json"] /* Data only: the request that a person is shown. */
      : file.endsWith("facts.ts") ? ["../format", "../shape"] : [];
    expect(imports, file).toEqual(allowed);
    const code = source.replaceAll(/\/\*\*?[^]*?\*\/|\/\/.*$|final window|criteria\.window|\bwindow: isCount\b|\blocation is not\b/gim, "")
      // The one request that ADR 0005 allows, to one constant address.
      .replace(file.endsWith("openai.ts") ? "await fetch(GATEWAY.route, {" : "\0", "");
    expect(code.match(/\bimport\b/g)?.length ?? 0, file).toBe([...source.matchAll(/^import .* from ".+";$/gm)].length);
    expect(code, file).not.toMatch(
      /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|window|document|globalThis|self|localStorage|sessionStorage|indexedDB|caches|navigator|location|history|console|eval|Function|Worker|postMessage|crypto)\b/);
  }
});
