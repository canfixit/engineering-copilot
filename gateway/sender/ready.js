// SPDX-License-Identifier: Apache-2.0
// Offline preflight. Only provision-diagnostic writes, and only to the new ledger.
import { PLAN } from "../src/plan.js";
import { refuseRoot } from "../src/serve.js";
import { diagnosticScope, next, priorReservation, provision } from "./ledger.js";

refuseRoot();
try {
  const [action, id, image, expected] = process.argv.slice(2);
  if (!action) {
    process.exitCode = next("/ledger") <= PLAN.length ? 0 : 1;
  } else {
    const prior = priorReservation("/prior");
    const scope = diagnosticScope(id, prior, image);
    if (action === "preview") {
      console.log(prior);
      console.log(`Step 1 only  ${scope.sha256}  ${PLAN[0].text}`);
    } else if (prior !== expected) {
      process.exitCode = 1;
    } else if (action === "provision-diagnostic") {
      console.log(provision("/ledger", scope));
    } else if (action !== "check-diagnostic" || next("/ledger", scope) !== 1) {
      process.exitCode = 1;
    }
  }
} catch {
  process.exitCode = 1;
}
