// SPDX-License-Identifier: Apache-2.0
// The sender of docs/adr/0007-live-sender.md. It is off, and opens no credential, unless COPILOT_LIVE is exactly
// "yes". It trusts the public certificate authorities that come with Node, and its only way out is "egress". It
// never makes a ledger.
import { readKey } from "../src/key.js";
import { listen, log, refuseRoot } from "../src/serve.js";
import { sending } from "../src/transport.js";
import { createSender } from "./server.js";

if (process.env.COPILOT_LIVE !== "yes") {
  log({ outcome: "disabled" });
  process.exit(1);
}
refuseRoot();
const { key, problem } = readKey("/run/secrets/openai_api_key");
if (problem) log({ outcome: "no credential", problem });
listen(createSender({ directory: "/ledger", key, transport: sending({ through: "egress" }), log }), { mode: "live", configured: Boolean(key) }, 8091, "sender");
