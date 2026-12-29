// SPDX-License-Identifier: Apache-2.0
// SYNTHETIC. Stands in for api.openai.com, with TLS, on a network without a way out. No model is involved.
// Writes a line for each connection and each request: what arrived and its hash, never the words or the
// credential. FAULT makes every answer go wrong in one way, or with "late" only come after 2 seconds.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import https from "node:https";
import { ANSWERS, completed, text } from "./transport.js";

const read = (name) => readFileSync(`/run/rehearsal/${name}`, "utf8");
const key = read("credential").trim();
const log = (entry) => { console.log(JSON.stringify(entry)); };
const JSON_TYPE = { "Content-Type": "application/json" };

/** What a provider must never do: it repeats the credential in every answer. */
const echo = (authorization) => JSON.stringify({ error: { message: authorization } });
const right = (authorization, words) => JSON.stringify({
  ...completed(text(JSON.stringify(ANSWERS[words] ?? null))), instructions: authorization, metadata: { authorization },
});
const FAULTS = {
  none: (response, authorization, words) => { response.writeHead(200, JSON_TYPE).end(right(authorization, words)); },
  late: (response, authorization, words) => { setTimeout(() => { FAULTS.none(response, authorization, words); }, 2000); },
  redirect: (response, authorization) => { response.writeHead(307, { ...JSON_TYPE, Location: "https://elsewhere.test/v1/responses" }).end(echo(authorization)); },
  broken: (response, authorization) => { response.writeHead(500, { ...JSON_TYPE, "Retry-After": "0" }).end(echo(authorization)); },
  reset: (response) => { response.socket.destroy(); },
  silent: (response) => { response.writeHead(200, JSON_TYPE); setInterval(() => { response.write(" "); }, 200).unref(); },
  wrong: (response, authorization) => { response.writeHead(200, JSON_TYPE).end(right(authorization, "Use 5 rad")); },
};
const answer = FAULTS[process.env.FAULT || "none"];

https.createServer({ key: read("key.txt"), cert: read("provider.txt") }, (request, response) => {
  const parts = [];
  request.on("data", (part) => { parts.push(part); }).on("end", () => {
    const body = Buffer.concat(parts);
    const { method, url, headers } = request;
    log({
      event: "request", method, host: headers.host, path: url, sha256: createHash("sha256").update(body).digest("hex"), bytes: body.length,
      headers: Object.keys(headers).sort().join(" "), credential: headers.authorization === `Bearer ${key}` ? "made up" : "other",
    });
    let words;
    try { words = JSON.parse(body).input; } catch { /* It has no answer. */ }
    answer(response, headers.authorization, words);
  });
}).on("connection", () => { log({ event: "connection" }); })
  .on("tlsClientError", () => { log({ event: "not trusted" }); })
  .listen(443, () => { log({ event: "ready", synthetic: true }); });
