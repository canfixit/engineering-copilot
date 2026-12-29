// SPDX-License-Identifier: Apache-2.0
// Asks the sender of docs/adr/0006-rehearsal-sender.md, which alone can reach a provider. It is told
// which approved request to send, and never any words, address or header.
import http from "node:http";
import { decoded, envelopeOf, LIMITS } from "./contract.js";
import { Failure } from "./failure.js";

/** The codes that this passes on, and whether the provider may have been asked. */
const CODES = new Map([
  ["not_approved", false], ["out_of_order", false], ["stopped", false], ["not_configured", false],
  ["timeout", true], ["refused", true], ["incomplete", true], ["invalid_reply", true],
]);

/** Asks once, on a connection of its own. Gives the envelope for a step of the plan. */
export const askSender = (address = "http://sender:8091/send") => ({ step, sha256, text }, signal) => new Promise((resolve, reject) => {
  const answered = (status, body) => {
    if (status === 200) {
      const envelope = envelopeOf(body, text);
      if (!envelope) throw new Failure("invalid_reply");
      return envelope;
    }
    const code = decoded(body)?.error?.code;
    if (!CODES.has(code)) throw new Failure("unavailable");
    throw Object.assign(new Failure(code), { unsent: !CODES.get(code) });
  };
  http.request(address, { method: "POST", agent: false, signal, headers: { "Content-Type": "application/json" } }, (response) => {
    let body = "";
    response.setEncoding("utf8").on("data", (data) => {
      body += data;
      if (body.length > LIMITS.envelope) { reject(new Failure("invalid_reply")); response.destroy(); }
    }).on("error", reject).on("end", () => { try { resolve(answered(response.statusCode, body)); } catch (error) { reject(error); } });
  }).on("error", reject).end(JSON.stringify({ step, sha256 }));
});
