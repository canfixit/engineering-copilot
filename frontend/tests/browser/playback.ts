// SPDX-License-Identifier: Apache-2.0
/** Whether a player showed every frame that was written. Its total includes those that it dropped. */
export const playedWhole = (
  { totalVideoFrames, droppedVideoFrames }: { totalVideoFrames: number; droppedVideoFrames: number }, written: number,
): boolean => totalVideoFrames === written && droppedVideoFrames === 0;
