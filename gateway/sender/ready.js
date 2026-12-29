// SPDX-License-Identifier: Apache-2.0
// Ends without an error only if the ledger has an approval with a step that can go next. scripts/copilot.sh asks this
// before it starts anything live. It changes nothing, and the sender still checks the ledger for each request.
import { PLAN } from "../src/plan.js";
import { refuseRoot } from "../src/serve.js";
import { next } from "./ledger.js";

refuseRoot();
try {
  process.exitCode = next("/ledger") <= PLAN.length ? 0 : 1;
} catch {
  process.exitCode = 1;
}
