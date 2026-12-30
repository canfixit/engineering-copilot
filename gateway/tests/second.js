// SPDX-License-Identifier: Apache-2.0
// A second sender on the ledger of another one, in a process of its own: asks it once for a step, and prints what it
// answered and what reached its stand-in for the provider. Used by receipt.test.js.
import { readFileSync } from "node:fs";
import http from "node:http";
import { createSender } from "../sender/server.js";
import { completed, KEY, reply } from "./support.js";

const [directory, step] = process.argv.slice(2);
const { requests } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
const asked = [];
const transport = async ({ body }) => { asked.push(JSON.parse(body).input); return reply(completed("made up")); };
const server = createSender({ directory, key: KEY, transport, log: () => {} });
server.listen(0, "127.0.0.1", () => {
  http.request({ host: "127.0.0.1", port: server.address().port, path: "/send", method: "POST", agent: false, headers: { "Content-Type": "application/json" } }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (data) => { text += data; })
      .on("end", () => { console.log(JSON.stringify([JSON.parse(text).error?.code ?? "answered", asked])); process.exit(); });
  }).end(JSON.stringify({ step: Number(step), sha256: requests[step - 1].sha256 }));
});
