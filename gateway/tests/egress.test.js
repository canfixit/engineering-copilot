// SPDX-License-Identifier: Apache-2.0
// The only way out of docs/adr/0007-live-sender.md: what it lets through to its one destination, and what it ends.
// Nothing here leaves this computer. The destination is a server of the test.
import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";
import tls from "node:tls";
import { createEgress } from "../egress/server.js";

const listening = async (t, server) => {
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => { server.close(); });
  return server.address().port;
};
/** A relay in front of a destination that keeps every byte it gets, and answers with `answer`. */
async function start(t, { answer = "hello back", limits } = {}) {
  const got = [], logs = [];
  const destination = await listening(t, net.createServer((socket) => {
    const parts = [];
    got.push(parts);
    socket.on("data", (data) => { parts.push(data); if (answer) socket.write(answer); }).on("error", () => {});
  }));
  const port = await listening(t, createEgress({ connect: () => net.connect(destination, "127.0.0.1"), log: (entry) => logs.push(entry), ...(limits && { limits }) }));
  /** Sends bytes, and gives what came back until the relay ended it, or until something came back. */
  const send = (bytes) => new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => { socket.write(bytes); });
    socket.setTimeout(3000, () => { socket.destroy(); resolve("nothing"); });
    socket.on("data", (data) => { resolve(String(data)); socket.destroy(); }).on("error", () => {}).on("close", () => { resolve("ended"); });
  });
  return { got, logs, port, send };
}

/** The very first bytes of a real client for this name. */
const helloFor = (t, options) => new Promise((resolve) => {
  const server = net.createServer((socket) => { socket.once("data", (data) => { resolve(data); socket.destroy(); }).on("error", () => {}); });
  server.listen(0, "127.0.0.1", () => { tls.connect({ port: server.address().port, host: "127.0.0.1", ...options }).on("error", () => {}); });
  t.after(() => { server.close(); });
});
const RIGHT = { servername: "api.openai.com" };
/** Adds an extension at the end of a ClientHello, and corrects the four lengths around it. */
function extended(hello, type, content) {
  const added = Buffer.concat([Buffer.from([type >> 8, type & 255, content.length >> 8, content.length & 255]), content]);
  const all = Buffer.concat([hello, added]);
  all.writeUInt16BE(all.readUInt16BE(3) + added.length, 3);
  all.writeUIntBE(all.readUIntBE(6, 3) + added.length, 6, 3);
  let at = 5 + 4 + 34;
  at += 1 + all[at];
  at += 2 + all.readUInt16BE(at);
  at += 1 + all[at];
  all.writeUInt16BE(all.readUInt16BE(at) + added.length, at);
  return all;
}

test("a client that names the provider gets through, byte for byte", async (t) => {
  const relay = await start(t);
  const hello = await helloFor(t, RIGHT);
  assert.equal(await relay.send(hello), "hello back");
  assert.deepEqual(Buffer.concat(relay.got[0]), hello);
});

test("whoever names something else, hides the name or does not speak TLS gets nowhere", async (t) => {
  const relay = await start(t);
  const right = await helloFor(t, RIGHT);
  const name = Buffer.from([0, 17, 0, 0, 14, ...Buffer.from("api.openai.com")]);
  for (const [what, bytes] of [
    ["another name", await helloFor(t, { servername: "elsewhere.test" })], ["a longer name", await helloFor(t, { servername: "api.openai.com.elsewhere.test" })],
    ["a part of it", await helloFor(t, { servername: "openai.com" })], ["another service of the provider", await helloFor(t, { servername: "files.openai.com" })],
    ["no name", await helloFor(t, {})], ["the name twice", extended(right, 0, name)], ["an encrypted name next to it", extended(right, 0xfe0d, Buffer.alloc(8))],
    ["a proxy request", "CONNECT api.openai.com:443 HTTP/1.1\r\nHost: api.openai.com:443\r\n\r\n"], ["plain HTTP", "POST /v1/responses HTTP/1.1\r\nHost: api.openai.com\r\n\r\n"],
    ["noise", Buffer.alloc(600, 22)], ["a hello in two records", Buffer.concat([Buffer.from([22, 3, 1, 0, 60]), right.subarray(5, 65), Buffer.from([22, 3, 1, 1, 0]), right.subarray(65)])],
  ]) assert.equal(await relay.send(bytes), "ended", what);
  assert.equal(relay.got.length, 0, "it did not even connect");
  assert.ok(relay.logs.every(({ event }) => event === "refused") && relay.logs.length === 11);
  assert.ok(!JSON.stringify(relay.logs).includes("elsewhere"), "no log repeats what it was sent");
  // The bytes that the two additions were made from are good.
  assert.equal(await relay.send(extended(right, 0x5555, Buffer.alloc(8))), "hello back");
});

test("a hello in small pieces is still read, and one that never ends is given up", async (t) => {
  const relay = await start(t, { limits: { connections: 3, up: 16_384, down: 131_072, time: 300 } });
  const hello = await helloFor(t, RIGHT);
  const socket = net.connect(relay.port, "127.0.0.1");
  for (const byte of [hello.subarray(0, 3), hello.subarray(3, 80), hello.subarray(80)]) { socket.write(byte); await new Promise((r) => { setTimeout(r, 20); }); }
  assert.equal(String(await new Promise((resolve) => { socket.once("data", resolve); })), "hello back");
  socket.destroy();
  assert.equal(await relay.send(hello.subarray(0, 100)), "ended");
  assert.equal(relay.got.length, 1);
});

test("it has limits of its own, which do not need the sender or its ledger", async (t) => {
  const hello = await helloFor(t, RIGHT);
  const relay = await start(t);
  assert.deepEqual([await relay.send(hello), await relay.send(hello), await relay.send(hello), await relay.send(hello)], ["hello back", "hello back", "hello back", "ended"]);
  assert.equal(relay.got.length, 3);

  const quiet = await start(t, { answer: "" });
  assert.equal(await quiet.send(Buffer.concat([hello, Buffer.alloc(20_000)])), "ended", "too much to send");
  assert.ok(Buffer.concat(quiet.got.flat()).length <= 16_384);
  const loud = await start(t, { answer: Buffer.alloc(140_000) });
  const arrived = await new Promise((resolve) => {
    let size = 0;
    net.connect(loud.port, "127.0.0.1", function () { this.write(hello); }).on("data", (data) => { size += data.length; }).on("error", () => {}).on("close", () => { resolve(size); });
  });
  assert.ok(arrived <= 131_072, "too much to receive");
});

test("a destination that cannot be reached ends the connection", async (t) => {
  const logs = [];
  const port = await listening(t, createEgress({ connect: () => net.connect(9, "127.0.0.1"), log: (entry) => logs.push(entry) }));
  const socket = net.connect(port, "127.0.0.1");
  socket.write(await helloFor(t, RIGHT));
  await new Promise((resolve) => { socket.on("error", () => {}).on("close", resolve); });
  assert.deepEqual(logs.map(({ event }) => event), ["unreachable"]);
});
