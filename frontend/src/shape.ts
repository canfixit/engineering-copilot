// SPDX-License-Identifier: Apache-2.0
// Checks of what an answer contains, for everything a person decides on or that is sent back.
export type Check = (value: unknown) => boolean;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export const isText = (value: unknown): value is string => typeof value === "string";
export const isId: Check = (value) => isText(value) && UUID.test(value);
export const isSha256: Check = (value) => isText(value) && SHA256.test(value);
/** Equal in every key, type and value, whatever the order of the keys. */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((part, i) => same(part, b[i]));
  if (!isObject(a) || !isObject(b)) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}
export const orNull = (check: Check): Check => (value) => value === null || check(value);
export const exactly = (expected: unknown): Check => (value) => value === expected;
export const shaped = (shape: Record<string, Check>): Check => (value) =>
  isObject(value) && Object.entries(shape).every(([name, check]) => check(value[name]));
