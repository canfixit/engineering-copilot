// SPDX-License-Identifier: Apache-2.0
// Which part of a plot is visible. Positions on an axis are fractions from its lower to its
// upper value, so the same rules serve linear, logarithmic and reversed axes.

export type Range = [number, number];
export type View = { x: Range; y: Range };

const to = (value: number, log: boolean) => (log ? Math.log10(value) : value);
const from = (value: number, log: boolean) => (log ? 10 ** value : value);

export function valueAt([low, high]: Range, fraction: number, log = false): number {
  const [a, b] = [to(low, log), to(high, log)];
  return from(a + (b - a) * fraction, log);
}

/** Whether a value is visible. A view moved to the edge of the data may miss it by rounding. */
export function within(value: number, [low, high]: Range): boolean {
  const rounding = (high - low) * 1e-9;
  return value >= low - rounding && value <= high + rounding;
}

/** Keep a range inside the full one, and wide enough for numbers to tell its ends apart. */
export function limit(range: Range, full: Range, log = false): Range {
  const [min, max] = [to(full[0], log), to(full[1], log)];
  let [low, high] = [to(range[0], log), to(range[1], log)];
  if (low > high) [low, high] = [high, low];
  if (high - low >= max - min) return full;
  const smallest = Math.max(Math.abs(min), Math.abs(max)) * 1e-11;
  if (high - low < smallest) {
    const middle = (low + high) / 2;
    [low, high] = [middle - smallest / 2, middle + smallest / 2];
  }
  const shift = Math.max(min - low, 0) - Math.max(high - max, 0);
  return [from(low + shift, log), from(high + shift, log)];
}

/** Factors above 1 enlarge. What is at `fraction` stays where it is. */
export function zoom(range: Range, fraction: number, factor: number, full: Range, log = false): Range {
  return limit(
    [valueAt(range, fraction - fraction / factor, log), valueAt(range, fraction + (1 - fraction) / factor, log)],
    full, log,
  );
}

export function pan(range: Range, fraction: number, full: Range, log = false): Range {
  return limit([valueAt(range, fraction, log), valueAt(range, 1 + fraction, log)], full, log);
}

/** The index of the value nearest to `target` in an ascending list. */
export function nearest(sorted: number[], target: number): number {
  let [low, high] = [0, sorted.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < target) low = middle + 1;
    else high = middle;
  }
  const before = sorted[low - 1];
  return before !== undefined && target - before <= (sorted[low] ?? 0) - target ? low - 1 : low;
}

/** How many digits tell neighbouring values apart in this range: at least 6, at most 12. */
export function digitsFor([low, high]: Range): number {
  const size = Math.max(Math.abs(low), Math.abs(high));
  return Math.min(Math.max(Math.ceil(Math.log10(size / (high - low))) + 3, 6), 12);
}
