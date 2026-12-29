// SPDX-License-Identifier: Apache-2.0
// The sender of a rehearsal. It trusts one certificate, which is that of the stand-in, and listens only on the
// network of the gateway, where it has the name "sender". It never makes a ledger.
import { readFileSync } from "node:fs";
import { readKey } from "../src/key.js";
import { listen, log, refuseRoot } from "../src/serve.js";
import { sending } from "../src/transport.js";
import { createSender, usableKey } from "./server.js";

refuseRoot();
const key = usableKey(readKey("/run/rehearsal/credential"));
const transport = sending({ ca: readFileSync("/run/rehearsal/provider.txt") });
listen(createSender({ directory: "/ledger", key, transport, log }), { mode: "rehearsal", configured: Boolean(key) }, 8091, "sender");
