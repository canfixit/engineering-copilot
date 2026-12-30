// SPDX-License-Identifier: Apache-2.0
// The only part that can reach a provider. It is told a step and a hash, and makes the request itself. See
// docs/adr/0006-rehearsal-sender.md for what it is trusted with.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { isDeepStrictEqual } from "node:util";
import { decoded, FIELDS, has } from "../src/contract.js";
import { Failure } from "../src/failure.js";
import { envelopeIn, requestFor } from "../src/openai.js";
import { PLAN } from "../src/plan.js";
import { until } from "../src/until.js";
import { acknowledged, answered, reserve } from "./ledger.js";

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
export function createSender({ directory, key, transport, log, time = TIME, plan = PLAN, scope }) {
  /** The answer that a page has not acknowledged yet: its approval, step and receipt. Only here, so a restart ends it. */
  let waiting;

  /** The approved request that a body with exactly these keys is about. */
  const about = async (request, keys) => {
    if (request.headers["content-type"] !== "application/json") throw new Failure("invalid_request");
    const wanted = decoded(await read(request));
    if (!has(wanted, keys)) throw new Failure("invalid_request");
    const approved = plan.find(({ step, sha256 }) => step === wanted.step && sha256 === wanted.sha256);
    if (!approved || (scope && (approved.step !== 1 || approved.sha256 !== scope.sha256))) throw new Failure("not_approved");
    return { ...approved, receipt: wanted.receipt };
  };

  const send = async (request, signal, entry) => {
    const { step, text, sha256, envelope } = await about(request, ["step", "sha256"]);
    if (!key) throw new Failure("not_configured");
    const outgoing = requestFor(text, key);
    // These very bytes are what is sent below.
    if (createHash("sha256").update(outgoing.body).digest("hex") !== sha256) throw new Failure("not_approved");
    signal.throwIfAborted();
    const approval = reserve(directory, step, scope);
    Object.assign(entry, { sent: true, step });
    const response = await transport(outgoing, signal);
    const diagnostic = {};
    if (response.status === 200) entry.reply = diagnostic;
    const found = await envelopeIn(response, text, diagnostic);
    if (!isDeepStrictEqual(found, envelope)) {
      diagnostic.issue = "envelope_mismatch";
      diagnostic.differences = Object.keys(envelope).filter((key) => !isDeepStrictEqual(found[key], envelope[key]));
      diagnostic.positionMismatch = FIELDS.some((key) => found.slots[key] !== null && envelope.slots[key] !== null &&
        !isDeepStrictEqual(found.slots[key], envelope.slots[key]));
      throw new Failure("invalid_reply");
    }
    // Nobody waits any more, so nobody knows how it ended.
    signal.throwIfAborted();
    answered(directory, step, approval, scope);
    waiting = { approval, step, receipt: randomBytes(32).toString("hex") };
    return { body: found, receipt: waiting.receipt };
  };

  /** Asks nobody. It only lets the next step go. */
  const received = async (request, signal, entry) => {
    const { step, receipt } = await about(request, ["step", "sha256", "receipt"]);
    entry.acknowledges = step;
    signal.throwIfAborted();
    if (!waiting || waiting.step !== step || waiting.receipt !== receipt) throw new Failure("stale_receipt");
    const { approval } = waiting;
    waiting = undefined; // It counts once, even if the disk fails now.
    acknowledged(directory, step, approval, scope);
    entry.outcome = "acknowledged";
    return { body: { version: 1, acknowledged: step } };
  };

  const places = new Map([["/send", send], ["/received", received]]);
  const attempt = async (request, signal, entry) => {
    const work = places.get(request.url);
    if (request.method !== "POST" || !work) throw new Failure("not_found");
    return work(request, signal, entry);
  };

  const server = http.createServer({ maxHeaderSize: 4096, headersTimeout: 5000 }, async (request, response) => {
    const began = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(new Failure("timeout")); }, time);
    response.on("close", () => { controller.abort(new Failure("cancelled")); });
    const entry = { outcome: "answered", status: 200, sent: false };
    let body, receipt;
    try {
      ({ body, receipt } = await until(controller.signal, attempt(request, controller.signal, entry)));
    } catch (error) {
      const { code, status, message, upstream } = error instanceof Failure ? error : new Failure("unavailable");
      // The code alone does not say it: a disk can fail before the request, and after it.
      body = { error: { code, message, details: [] }, sent: entry.sent };
      Object.assign(entry, { outcome: code, status }, upstream && { upstream });
    }
    clearTimeout(timer);
    log({ ...entry, ms: Math.round(performance.now() - began) });
    response.writeHead(entry.status, {
      "Content-Type": "application/json", ...(receipt && { "X-Copilot-Receipt": receipt }), ...(!request.complete && { Connection: "close" }),
    }).end(JSON.stringify(body));
  });
  server.maxConnections = 32;
  return server;
}
