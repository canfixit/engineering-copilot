// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { bytes, exact, numberAt, percent, rounded, signed, time, vectorAt, words } from "../src/format";

test("computed values keep six significant digits and never look like zero", () => {
  expect(rounded(0.527213642142)).toBe("0.527214");
  expect(rounded(0.0116358902154)).toBe("0.0116359");
  expect(rounded(6.00465653565e-10)).toBe("6.00466 × 10^−10");
  expect(rounded(-1.7558779622533331)).toBe("−1.75588");
  expect(rounded(0)).toBe("0");
});

test("stated values are written exactly", () => {
  expect(exact(1e-5)).toBe("1 × 10^−5");
  expect(exact(0.000015)).toBe("1.5 × 10^−5");
  expect(exact(0.001)).toBe("0.001");
  expect(exact(2_000_000)).toBe("2,000,000");
  expect(exact(1.225)).toBe("1.225");
  expect(exact(1234.56789)).toBe("1,234.56789");
});

test("missing and unusual values are not turned into numbers", () => {
  expect(rounded(NaN)).toBe("NaN");
  expect(numberAt({ a: { b: "1" } }, "a", "b")).toBeNull();
  expect(numberAt(null, "a")).toBeNull();
  expect(vectorAt({ axis: [0, "x"] }, "axis")).toBeNull();
  expect(vectorAt({ axis: [0, 0, -1] }, "axis")).toBe("(0, 0, −1)");
  expect(vectorAt({ c: [0.25, 1e-9] }, "c")).toBe("(0.25, 1 × 10^−9)");
  expect(time(null)).toBe("Not recorded");
  expect(time("soon")).toBe("soon");
  expect(bytes(null)).toBe("Not recorded");
});

test("times are in UTC, and codes are readable", () => {
  expect(time("2026-12-23T07:09:21.613997Z")).toBe("2026-12-23 07:09:21 UTC");
  expect(time("2026-12-23T07:09:21+10:00")).toBe("2026-12-22 21:09:21 UTC");
  expect(words("not_converged")).toBe("Not converged");
  expect(bytes(81082)).toBe("81.1 kB");
});

test("differences keep their sign, and never look like zero", () => {
  expect(signed(0.5272136415415343)).toBe("+0.527214");
  expect(signed(-0.002830091304489999, exact)).toBe("−0.002830091304489999");
  expect(signed(0)).toBe("0");
  expect(percent(0.32138949947898987)).toBe("+32.14%");
  expect(percent(-0.2432208668267081)).toBe("−24.32%");
  expect(percent(0.0000012)).toBe("+0.0001200%");
  expect(percent(0)).toBe("0.000%");
});
