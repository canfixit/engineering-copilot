// SPDX-License-Identifier: Apache-2.0
// The provider that needs nothing but this page: a fixed grammar, and no model.
import type { Provider } from "./contract";
import { read } from "./grammar";

export const offline: Provider = {
  name: "Fixed grammar, version 1, in this page. No AI model and no network",
  interpret: ({ text }) => Promise.resolve(JSON.stringify(read(text))),
};
