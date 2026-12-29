// SPDX-License-Identifier: Apache-2.0
// The only way out, for the sender of docs/adr/0007-live-sender.md. It passes on encrypted bytes to one
// destination, which nobody can tell it. TLS ends in the sender and at the provider, so it never sees the
// credential, the request or the answer.
import net from "node:net";
import { nameIn } from "./hello.js";

export const DESTINATION = { host: "api.openai.com", port: 443 };
/**
 * Connections until a restart, bytes and milliseconds for each. Three requests need no more, and these hold
 * whatever the sender does. They are no spending limit: only the ledger survives a restart.
 */
export const LIMITS = { connections: 3, up: 16_384, down: 131_072, time: 10_000 };

/** @param connect opens a connection to the one destination */
export function createEgress({ connect, log, limits = LIMITS }) {
  let left = limits.connections;
  const server = net.createServer((client) => {
    let first = Buffer.alloc(0);
    let up = 0, down = 0, provider, over = false;
    const end = (event) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      log({ event, up, down });
      client.destroy();
      provider?.destroy();
    };
    const timer = setTimeout(() => { end("timeout"); }, limits.time);

    const open = () => {
      left -= 1;
      let reached = false;
      provider = connect();
      provider.on("connect", () => { reached = true; }).on("error", () => { end(reached ? "closed" : "unreachable"); })
        .on("data", (data) => {
          down += data.length;
          if (down > limits.down) end("too much");
          else client.write(data);
        })
        // What has arrived is still passed on.
        .on("end", () => { client.end(); });
      provider.write(first);
    };

    client.on("error", () => { end("closed"); }).on("close", () => { end("closed"); }).on("data", (data) => {
      if (over) return;
      up += data.length;
      if (up > limits.up) { end("too much"); return; }
      if (provider) { provider.write(data); return; }
      first = Buffer.concat([first, data]);
      const name = nameIn(first);
      if (name === undefined) return;
      if (name !== DESTINATION.host || left <= 0) end("refused");
      else open();
    });
  });
  server.maxConnections = 8;
  return server;
}
