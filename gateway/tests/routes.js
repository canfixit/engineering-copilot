// SPDX-License-Identifier: Apache-2.0
// Runs inside a container and prints every way out of it that works: a default route, a name that is found or
// an address that answers. Arguments are "name:NAME" and "HOST:PORT". The addresses of the outside are those
// that are reserved for documentation, so nothing real is asked even if there is a way.
const { readFileSync } = require("node:fs");
const dns = require("node:dns");
const net = require("node:net");

const found = [];
const routes = readFileSync("/proc/net/route", "utf8").trim().split("\n").slice(1).map((line) => line.split("\t"));
if (routes.some(([, destination, gateway]) => destination === "00000000" || gateway !== "00000000")) found.push("a route to elsewhere");
const checks = process.argv.slice(2).map((what) => new Promise((resolve) => {
  if (what.startsWith("name:")) { dns.lookup(what.slice(5), (error, address) => { if (!error) found.push(`${what.slice(5)} is ${address}`); resolve(); }); return; }
  const split = what.lastIndexOf(":");
  const socket = net.connect({ host: what.slice(0, split), port: Number(what.slice(split + 1)), timeout: 2000 });
  socket.on("connect", () => { found.push(`connected to ${what}`); socket.destroy(); resolve(); });
  socket.on("error", () => { resolve(); }).on("timeout", () => { socket.destroy(); resolve(); });
}));
Promise.all(checks).then(() => { console.log(found.sort().join(", ") || "none"); });
