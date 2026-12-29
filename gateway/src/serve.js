// SPDX-License-Identifier: Apache-2.0
import { createGateway } from "./server.js";

export const log = (entry) => { console.log(JSON.stringify(entry)); };

/** Ends the program if root runs it. For a program that opens a credential or a ledger this has to come first. */
export function refuseRoot() {
  if (process.getuid() !== 0) return;
  log({ outcome: "refused to run as root" });
  process.exit(1);
}

/** Listens inside the container. No Compose file publishes a port of it. */
export function listen(server, ready, ...where) {
  // Without this Node prints the exception, and with it whatever it has in it.
  process.on("uncaughtException", () => { log({ outcome: "stopped" }); process.exit(1); });
  refuseRoot();
  server.listen(...where, () => { log({ outcome: "ready", ...ready }); });
}

export const serve = (mode, ask, tell) => { listen(createGateway({ mode, ask, tell, log }), { mode, configured: Boolean(ask) }, 8090); };
