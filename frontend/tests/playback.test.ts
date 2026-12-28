// SPDX-License-Identifier: Apache-2.0
import { expect, test } from "vitest";

import { playedWhole } from "./browser/playback";

// 174 seconds at 15 frames a second.
const WRITTEN = 2610;

test("a film was played whole only if every written frame was decoded and none was dropped", () => {
  expect(playedWhole({ totalVideoFrames: 2610, droppedVideoFrames: 0 }, WRITTEN)).toBe(true);
  expect(playedWhole({ totalVideoFrames: 2608, droppedVideoFrames: 1 }, WRITTEN)).toBe(false);
  expect(playedWhole({ totalVideoFrames: 2609, droppedVideoFrames: 0 }, WRITTEN)).toBe(false);
  expect(playedWhole({ totalVideoFrames: 2610, droppedVideoFrames: 1 }, WRITTEN)).toBe(false);
});
