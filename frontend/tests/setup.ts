// SPDX-License-Identifier: Apache-2.0
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// The checks run beside each other and keep every processor busy, so the first render of a
// file can take five times as long as alone. These limits only stop a test that hangs.
configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 20_000 });
// jsdom has no object URLs.
URL.createObjectURL = (blob) => `blob:${(blob as Blob).size}`;
URL.revokeObjectURL = () => {};
// jsdom's dialogs may lack these.
HTMLDialogElement.prototype.showModal = function () { this.open = true; };
HTMLDialogElement.prototype.close = function () { this.open = false; };
// jsdom lays nothing out, so nothing changes its size until a test calls `resized`.
const observers = new Set<() => void>();
export const resized = () => { observers.forEach((notify) => { notify(); }); };
globalThis.ResizeObserver = class {
  readonly #notify: () => void;
  constructor(callback: ResizeObserverCallback) { this.#notify = () => { callback([], this); }; }
  observe() { observers.add(this.#notify); }
  unobserve() { observers.delete(this.#notify); }
  disconnect() { observers.delete(this.#notify); }
};
beforeEach(() => { window.history.replaceState(null, "", "/"); });
afterEach(cleanup);
