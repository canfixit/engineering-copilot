// SPDX-License-Identifier: Apache-2.0
// The sender of docs/adr/0007-live-sender.md. It is off, and opens no credential, unless COPILOT_LIVE is exactly
// "yes". It trusts the public certificate authorities that come with Node, and its only way out is "egress". It
// never makes a ledger.
import { readKey } from "../src/key.js";
import { listen, log, refuseRoot } from "../src/serve.js";
import { sending } from "../src/transport.js";
import { createSender } from "./server.js";
import { diagnosticScope, next } from "./ledger.js";

if (process.env.COPILOT_LIVE !== "yes") {
  log({ outcome: "disabled" });
  process.exit(1);
}
refuseRoot();
let scope;
if (process.argv.length > 2) {
  try {
    if (process.argv.length !== 6 || process.argv[2] !== "diagnostic") throw new Error();
    scope = diagnosticScope(...process.argv.slice(3));
    next("/ledger", scope);
  } catch {
    log({ outcome: "stopped" });
    process.exit(1);
  }
}
const { key, problem } = readKey("/run/secrets/openai_api_key");
if (problem) log({ outcome: "no credential", problem });
listen(createSender({ directory: "/ledger", key, transport: sending({ through: "egress" }), log, scope }),
  { mode: "live", configured: Boolean(key), ...(scope && { diagnostic: scope.id }) }, 8091, "sender");
