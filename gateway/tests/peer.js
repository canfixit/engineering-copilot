// SPDX-License-Identifier: Apache-2.0
// Stands in for api.openai.com on a network without a way out. Writes one line for each connection
// and each request, and says of the credential only whether it is the made-up one.
import { readFileSync } from "node:fs";
import https from "node:https";
import { completed, envelope } from "./support.js";

const key = readFileSync("/tls/credential", "utf8").trim();
const server = https.createServer({ key: readFileSync("/tls/key.txt"), cert: readFileSync("/tls/cert.txt") }, (request, response) => {
  let body = "";
  request.setEncoding("utf8").on("data", (data) => { body += data; }).on("end", () => {
    const { input, store } = JSON.parse(body);
    const { authorization, host } = request.headers;
    console.log(`request ${request.method} ${host}${request.url} store=${store} credential=${authorization === `Bearer ${key}` ? "ok" : "wrong"}`);
    const json = { "Content-Type": "application/json" };
    // What a provider must never do: it repeats the credential in every answer.
    const echo = { error: { message: authorization, code: authorization } };
    if (input === "redirect") response.writeHead(307, { ...json, Location: `https://api.openai.com/elsewhere?${authorization}` }).end(JSON.stringify(echo));
    else if (input === "broken") response.writeHead(500, { ...json, "Retry-After": "0" }).end(JSON.stringify(echo));
    else if (input === "reset") request.socket.destroy();
    else if (input === "slow") { response.writeHead(200, json); setInterval(() => { response.write(" "); }, 200).unref(); }
    else response.writeHead(200, json).end(JSON.stringify(completed(JSON.stringify(envelope()), { instructions: authorization, metadata: { authorization } })));
  });
});
server.on("connection", () => { console.log("connection"); }).on("tlsClientError", () => { console.log("refused by the client"); });
server.listen(443, () => { console.log("ready"); });
