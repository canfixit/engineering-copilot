// SPDX-License-Identifier: Apache-2.0
import { createGateway } from "./server.js";

export const log = (entry) => { console.log(JSON.stringify(entry)); };

/** Listens inside the container. No Compose file publishes a port of it. */
export function listen(server, ready, ...where) {
  // Without this Node prints the exception, and with it whatever it has in it.
  process.on("uncaughtException", () => { log({ outcome: "stopped" }); process.exit(1); });
  if (process.getuid() === 0) {
    log({ outcome: "refused to run as root" });
    process.exit(1);
  }
  server.listen(...where, () => { log({ outcome: "ready", ...ready }); });
}

export const serve = (mode, ask, tell) => { listen(createGateway({ mode, ask, tell, log }), { mode, configured: Boolean(ask) }, 8090); };
