// SPDX-License-Identifier: Apache-2.0
// How recorded values are written. Nothing here calculates a new engineering value.
import type { Run } from "./api/client";

export const MISSING = "Not recorded";

/** With "^" before an exponent. The `Digits` component raises what follows it. */
function written(plain: string): string {
  return plain.replaceAll("-", "−").replace("e", " × 10^").replace("^+", "^");
}

/** Small and very large values in scientific notation, never rounded to look like zero. */
function needsExponent(value: number): boolean {
  const size = Math.abs(value);
  return size !== 0 && (size < 1e-3 || size >= 1e7);
}

/** A stated value, such as an input or a limit: exactly as given. */
export function exact(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (needsExponent(value)) return written(value.toExponential());
  const [whole = "", fraction] = String(value).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return written(fraction === undefined ? grouped : `${grouped}.${fraction}`);
}

/** A computed result, to six significant digits. Show `exact` alongside, as a tooltip. */
export function rounded(value: number, digits = 6): string {
  if (!Number.isFinite(value)) return String(value);
  if (value === 0 || Number.isInteger(value)) return exact(value);
  return written(needsExponent(value) ? value.toExponential(digits - 1) : value.toPrecision(digits));
}

/** A difference that the API calculated, always with its sign. */
export function signed(value: number, how: (value: number) => string = rounded): string {
  return value > 0 ? `+${how(value)}` : how(value);
}

const PERCENT = new Intl.NumberFormat("en", {
  style: "percent",
  signDisplay: "exceptZero",
  minimumSignificantDigits: 4,
  maximumSignificantDigits: 4,
});
/** A fraction that the API calculated, written as a percentage with its sign. */
export function percent(value: number): string {
  return PERCENT.format(value).replace("-", "−");
}

/** Always in UTC, as recorded, whatever the computer's time zone. */
export function time(value: string | null): string {
  if (value === null) return MISSING;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return value;
  return `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

export function bytes(value: number | null): string {
  if (value === null) return MISSING;
  if (value < 1000) return `${value} B`;
  return value < 1e6 ? `${(value / 1e3).toFixed(1)} kB` : `${(value / 1e6).toFixed(1)} MB`;
}

/** `not_converged` becomes "Not converged". Unknown values stay readable. */
export function words(value: string): string {
  const text = value.replaceAll("_", " ").replaceAll("/", " / ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function runName(run: Run): string {
  return run.archive_reference ?? `Run ${run.id.slice(0, 8)}`;
}

/** Read a value from a record whose inner fields the API does not describe. */
export function at(value: unknown, ...path: (string | number)[]): unknown {
  let found = value;
  for (const key of path) {
    if (typeof found !== "object" || found === null) return undefined;
    found = (found as Record<string | number, unknown>)[key];
  }
  return found;
}

export function numberAt(value: unknown, ...path: (string | number)[]): number | null {
  const found = at(value, ...path);
  return typeof found === "number" ? found : null;
}

export function textAt(value: unknown, ...path: (string | number)[]): string | null {
  const found = at(value, ...path);
  return typeof found === "string" ? found : null;
}

export function vectorAt(value: unknown, ...path: (string | number)[]): string | null {
  const found = at(value, ...path);
  if (!Array.isArray(found) || !found.every((v) => typeof v === "number")) return null;
  return `(${found.map((v: number) => exact(Number(v.toPrecision(6)))).join(", ")})`;
}

export function entriesAt(value: unknown, ...path: (string | number)[]): [string, unknown][] {
  const found = at(value, ...path);
  return typeof found === "object" && found !== null ? Object.entries(found) : [];
}
