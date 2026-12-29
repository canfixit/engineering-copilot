// SPDX-License-Identifier: Apache-2.0
// The only part that can reach a provider. It is told a step and a hash, and makes the request itself. See
// docs/adr/0006-rehearsal-sender.md for what it is trusted with.
import { createHash } from "node:crypto";
import http from "node:http";
import { isDeepStrictEqual } from "node:util";
import { decoded, has } from "../src/contract.js";
import { Failure } from "../src/failure.js";
import { envelopeIn, requestFor } from "../src/openai.js";
import { PLAN } from "../src/plan.js";
import { until } from "../src/until.js";
import { finish, reserve } from "./ledger.js";

const LONGEST = 256;
/** Milliseconds for one attempt. The gateway waits for 9 seconds, and should hear why before that. */
const TIME = 8000;

/** A rehearsal has no use for a real credential, so one is not even kept. */
export const usableKey = ({ key }) => (key?.startsWith("canary-credential-") ? key : undefined);

async function read(request) {
  const parts = [];
  let size = 0;
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > LONGEST) throw new Failure("invalid_request");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** @param transport sends one request, as in ../src/transport.js */
export function createSender({ directory, key, transport, log, time = TIME, plan = PLAN }) {
  const attempt = async (request, signal, entry) => {
    if (request.method !== "POST" || request.url !== "/send") throw new Failure("not_found");
    if (request.headers["content-type"] !== "application/json") throw new Failure("invalid_request");
    const wanted = decoded(await read(request));
    if (!has(wanted, ["step", "sha256"])) throw new Failure("invalid_request");
    const approved = plan.find(({ step, sha256 }) => step === wanted.step && sha256 === wanted.sha256);
    if (!approved) throw new Failure("not_approved");
    if (!key) throw new Failure("not_configured");
    const { step, text, sha256, envelope } = approved;
    const outgoing = requestFor(text, key);
    // These very bytes are what is sent below.
    if (createHash("sha256").update(outgoing.body).digest("hex") !== sha256) throw new Failure("not_approved");
    signal.throwIfAborted();
    reserve(directory, step);
    Object.assign(entry, { sent: true, step });
    const found = await envelopeIn(await transport(outgoing, signal), text);
    if (!isDeepStrictEqual(found, envelope)) throw new Failure("invalid_reply");
    // Nobody waits any more, so nobody knows how it ended.
    signal.throwIfAborted();
    finish(directory, step);
    return found;
  };

  const server = http.createServer({ maxHeaderSize: 4096, headersTimeout: 5000 }, async (request, response) => {
    const began = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(new Failure("timeout")); }, time);
    response.on("close", () => { controller.abort(new Failure("cancelled")); });
    const entry = { outcome: "answered", status: 200, sent: false };
    let body;
    try {
      body = await until(controller.signal, attempt(request, controller.signal, entry));
    } catch (error) {
      const { code, status, message, upstream } = error instanceof Failure ? error : new Failure("unavailable");
      body = { error: { code, message, details: [] } };
      Object.assign(entry, { outcome: code, status }, upstream && { upstream });
    }
    clearTimeout(timer);
    log({ ...entry, ms: Math.round(performance.now() - began) });
    response.writeHead(entry.status, { "Content-Type": "application/json", ...(!request.complete && { Connection: "close" }) }).end(JSON.stringify(body));
  });
  server.maxConnections = 32;
  return server;
}
