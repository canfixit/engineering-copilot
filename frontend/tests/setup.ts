// SPDX-License-Identifier: Apache-2.0
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

// jsdom has no object URLs.
URL.createObjectURL = (blob) => `blob:${(blob as Blob).size}`;
URL.revokeObjectURL = () => {};
beforeEach(() => { window.history.replaceState(null, "", "/"); });
afterEach(cleanup);
