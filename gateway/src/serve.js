// SPDX-License-Identifier: Apache-2.0
import { createGateway } from "./server.js";

const log = (entry) => { console.log(JSON.stringify(entry)); };

/** Listens inside the container. compose.copilot.yaml publishes no port of it. */
export function serve(mode, ask) {
  // Without this Node prints the exception, and with it whatever it has in it.
  process.on("uncaughtException", () => { log({ outcome: "stopped" }); process.exit(1); });
  if (process.getuid() === 0) {
    log({ outcome: "refused to run as root" });
    process.exit(1);
  }
  createGateway({ mode, ask, log }).listen(8090, () => { log({ outcome: "ready", mode, configured: Boolean(ask) }); });
}
