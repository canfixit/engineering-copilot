// SPDX-License-Identifier: Apache-2.0
// Listens only on the network of the sender, where it has the name "egress". Off unless COPILOT_LIVE is exactly "yes".
import net from "node:net";
import { listen, log } from "../src/serve.js";
import { createEgress, DESTINATION } from "./server.js";

if (process.env.COPILOT_LIVE !== "yes") {
  log({ outcome: "disabled" });
  process.exit(1);
}
listen(createEgress({ connect: () => net.connect(DESTINATION), log }), { mode: "live" }, 443, "egress");
