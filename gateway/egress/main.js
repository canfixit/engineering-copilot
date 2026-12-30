// SPDX-License-Identifier: Apache-2.0
// Listens only on the network of the sender, where it has the name "egress". Off unless COPILOT_LIVE is exactly "yes".
import net from "node:net";
import { listen, log } from "../src/serve.js";
import { createEgress, DESTINATION, LIMITS } from "./server.js";

if (process.env.COPILOT_LIVE !== "yes") {
  log({ outcome: "disabled" });
  process.exit(1);
}
const limits = process.argv[2] === "diagnostic" ? { ...LIMITS, connections: 1 } : LIMITS;
listen(createEgress({ connect: () => net.connect(DESTINATION), log, limits }), { mode: "live" }, 443, "egress");
