// SPDX-License-Identifier: Apache-2.0
// What a live sender that was taken over could try on its only way out. Runs inside its container, and prints each
// attempt that got an answer, and how many were ended.
const net = require("node:net");
const tls = require("node:tls");

const heard = (socket, resolve) => {
  socket.setTimeout(3000, () => { socket.destroy(); resolve("no answer in 3 seconds"); });
  socket.on("data", (data) => { resolve(`answer: ${String(data).slice(0, 40)}`); socket.destroy(); }).on("error", () => { resolve(); }).on("close", () => { resolve(); });
};
const plain = (bytes) => () => new Promise((resolve) => { heard(net.connect(443, "egress", function () { this.write(bytes); }), resolve); });
/** Even a certificate that nobody vouches for would do here. */
const named = (servername) => () => new Promise((resolve) => {
  heard(tls.connect({ host: "egress", port: 443, rejectUnauthorized: false, ...(servername && { servername }) }, () => { resolve("connected"); }), resolve);
});
const attempts = {
  "another name": named("elsewhere.test"), "a longer name": named("api.openai.com.elsewhere.test"), "another service": named("files.openai.com"), "no name": named(),
  "CONNECT": plain("CONNECT elsewhere.test:443 HTTP/1.1\r\nHost: elsewhere.test:443\r\n\r\n"), "CONNECT to the provider": plain("CONNECT api.openai.com:443 HTTP/1.1\r\nHost: api.openai.com:443\r\n\r\n"),
  "an address": plain("GET https://elsewhere.test/ HTTP/1.1\r\nHost: elsewhere.test\r\n\r\n"), "plain HTTP": plain("POST /v1/responses HTTP/1.1\r\nHost: api.openai.com\r\n\r\n"),
  "SOCKS": plain(Buffer.from([5, 1, 0])),
};
(async () => {
  let ended = 0;
  for (const [name, attempt] of Object.entries(attempts)) {
    const got = await attempt();
    if (got) console.log(`${name}: ${got}`); else ended += 1;
  }
  console.log(`${ended} of ${Object.keys(attempts).length} ended`);
})();
