// SPDX-License-Identifier: Apache-2.0
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

// jsdom has no object URLs.
URL.createObjectURL = (blob) => `blob:${(blob as Blob).size}`;
URL.revokeObjectURL = () => {};
// jsdom's dialogs may lack these.
HTMLDialogElement.prototype.showModal = function () { this.open = true; };
HTMLDialogElement.prototype.close = function () { this.open = false; };
beforeEach(() => { window.history.replaceState(null, "", "/"); });
afterEach(cleanup);
