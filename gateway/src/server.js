// SPDX-License-Identifier: Apache-2.0
// The one route of the gateway. The proxy has the same rules, and neither relies on the other.
import http from "node:http";
import { approvedIn, LIMITS, receiptIn, ROUTE, textOf } from "./contract.js";
import { Failure } from "./failure.js";
import { until } from "./until.js";

const OVERRIDES = ["x-http-method-override", "x-http-method", "x-method-override"];

/** "name:port" with the port written out, or undefined for any other host name or port. */
function authority(text) {
  const [, name, port = "80"] = /^(localhost|127\.0\.0\.1)(?::([1-9]\d{0,4}))?$/.exec(text) ?? [];
  return name && Number(port) <= 65535 ? `${name}:${port}` : undefined;
}

/** Why a request is refused before its body is read, as frontend/vite.config.ts does for a write. */
function refusal({ method, url, headersDistinct: headers }) {
  const [host, ...hosts] = headers.host ?? [];
  const site = hosts.length === 0 ? authority((host ?? "").toLowerCase()) : undefined;
  if (!site) return "misdirected";
  if (OVERRIDES.some((name) => headers[name])) return "method_not_allowed";
  if (url !== ROUTE) return "not_found";
  if (method !== "POST") return "method_not_allowed";
  const { origin: [page, ...pages] = [""], "sec-fetch-site": from = ["same-origin"], "content-type": type = [] } = headers;
  if (pages.length > 0 || !page.startsWith("http://") || authority(page.slice("http://".length)) !== site) return "cross_origin_refused";
  if (from.length !== 1 || from[0] !== "same-origin") return "cross_origin_refused";
  // A form of another site can send every other type without asking first.
  const json = type.length === 1 && /^application\/json(?:[ \t]*;[ \t]*charset=utf-8)?$/i.test(type[0]);
  if (!json || headers["content-encoding"]) return "json_required";
  return Number(headers["content-length"]?.[0] ?? 0) > LIMITS.body ? "too_large" : undefined;
}

async function read(request) {
  const parts = [];
  let size = 0;
  for await (const part of request.iterator({ destroyOnReturn: false })) {
    size += part.length;
    if (size > LIMITS.body) throw new Failure("too_large");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * @param mode what the answers are: "live", "fake", "rehearsal" or "disabled". The page can show it. If it is "live"
 *   or "rehearsal", only the approved requests of plan.js are taken.
 * @param ask gives the envelope for a text, or is nothing if there is no provider to ask. For an approved request it
 *   gives the envelope with its receipt
 * @param tell only for approved requests: passes on that the page has an answer
 * @param log gets one entry for each request, which has no words of the request or the answer
 */
export function createGateway({ mode, ask, tell, log, time = LIMITS.time, attempts = LIMITS.attempts }) {
  const approved = mode === "live" || mode === "rehearsal";
  let busy = false;
  let left = attempts;
  let lost = false;

  const answer = async (request, signal, entry) => {
    const refused = refusal(request);
    if (refused) throw new Failure(refused);
    const body = await read(request);
    if (mode === "disabled") throw new Failure("disabled");
    const receipt = approved ? receiptIn(body) : undefined;
    if (receipt) {
      entry.acknowledges = receipt.step;
      if (lost || !tell) throw new Failure("stopped");
      signal.throwIfAborted();
      const said = await until(signal, tell(receipt, signal));
      entry.outcome = "acknowledged";
      return { body: said };
    }
    if (receipt === null) throw new Failure("not_approved");
    const wanted = approved ? approvedIn(body, mode === "live") : textOf(body);
    if (wanted === undefined) throw new Failure("invalid_request");
    if (wanted === null) throw new Failure("not_approved");
    if (!ask) throw new Failure("not_configured");
    if (lost) throw new Failure("stopped");
    if (busy) throw new Failure("busy");
    if (left <= 0) throw new Failure("budget_spent");
    signal.throwIfAborted();
    busy = entry.sent = true;
    // Counted before it is sent, because an attempt that fails may still be charged.
    left -= 1;
    try {
      const found = await until(signal, ask(wanted, signal));
      return approved ? { body: found.envelope, receipt: found.receipt } : { body: found };
    } finally {
      busy = false;
    }
  };

  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000 }, async (request, response) => {
    const began = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(new Failure("timeout")); }, time);
    const entry = { outcome: "answered", status: 200, sent: false };
    response.on("close", () => {
      // The next approved request needs a person who has seen this answer.
      if (approved && entry.sent && !response.writableFinished) lost = true;
      controller.abort(new Failure("cancelled"));
    });
    let body, receipt;
    try {
      ({ body, receipt } = await until(controller.signal, answer(request, controller.signal, entry)));
    } catch (error) {
      // Anything unexpected is not described, neither here nor in the answer.
      const { code, status, message, upstream } = error instanceof Failure ? error : new Failure("unavailable");
      body = { error: { code, message, details: [] } };
      Object.assign(entry, { outcome: code, status }, upstream && { upstream }, error.unsent && { sent: false });
    }
    clearTimeout(timer);
    log({ ...entry, ms: Math.round(performance.now() - began) });
    response.writeHead(entry.status, {
      "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Copilot-Mode": mode,
      ...(receipt && { "X-Copilot-Receipt": receipt }),
      // What is left of a body that was not read is not the next request.
      ...(!request.complete && { Connection: "close" }),
    }).end(JSON.stringify(body));
  });
  server.maxConnections = 32;
  return server;
}
