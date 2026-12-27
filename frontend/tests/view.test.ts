// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { digitsFor, limit, nearest, pan, type Range, valueAt, within, zoom } from "../src/view";

const near = (actual: Range, expected: Range) => {
  actual.forEach((v, i) => { expect(v / (expected[i] ?? NaN)).toBeCloseTo(1, 9); });
};

test("zooming keeps the point under the cursor in place", () => {
  expect(zoom([0, 100], 0.25, 2, [0, 100])).toEqual([12.5, 62.5]);
  const range = zoom([1e-10, 1], 0.5, 2, [1e-10, 1], true);
  near(range, [10 ** -7.5, 10 ** -2.5]);
  expect(valueAt(range, 0.5, true) / 1e-5).toBeCloseTo(1, 9);
});

test("zooming out and panning stop at the data", () => {
  expect(zoom([10, 20], 0.5, 0.01, [0, 100])).toEqual([0, 100]);
  expect(pan([10, 20], 0.5, [0, 100])).toEqual([15, 25]);
  expect(pan([10, 20], 50, [0, 100])).toEqual([90, 100]);
  expect(pan([10, 20], -50, [0, 100])).toEqual([0, 10]);
});

test("a range can be reversed or empty, and never becomes unusable", () => {
  expect(limit([20, 10], [0, 100])).toEqual([10, 20]);
  const [low, high] = limit([50, 50], [0, 100]);
  expect(high).toBeGreaterThan(low);
});

test("the nearest value is found", () => {
  const xs = [0, 1, 4, 9];
  expect([-5, 0.4, 0.6, 2.6, 6.4, 6.6, 50].map((v) => nearest(xs, v))).toEqual([0, 0, 1, 2, 2, 3, 3]);
});

test("a narrow view reads more digits", () => {
  expect(digitsFor([-1.8, 1])).toBe(6);
  expect(digitsFor([0.01163589, 0.0116358906])).toBe(11);
  expect(digitsFor([1, 1 + 1e-13])).toBe(12);
});

test("the edge of a view belongs to it, also after panning there", () => {
  const edge = pan([334.17, 1666.83], -50, [1, 2000]);
  expect([0.99, 1, 1333, 1334].map((v) => within(v, edge))).toEqual([false, true, true, false]);
  expect([1950, 1951, 1952].map((v) => within(v, [1951, 1951.9]))).toEqual([false, true, false]);
});
