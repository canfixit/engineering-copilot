// SPDX-License-Identifier: Apache-2.0
// Asks the sender of docs/adr/0006-rehearsal-sender.md, which alone can reach a provider. It is told
// which approved request to send or which answer arrived, and never any words, address or header.
import http from "node:http";
import { decoded, envelopeOf, has, isReceipt, LIMITS } from "./contract.js";
import { Failure } from "./failure.js";

/** The codes that this passes on. */
const CODES = ["not_approved", "out_of_order", "stopped", "stale_receipt", "not_configured", "timeout", "refused", "incomplete", "invalid_reply"];

/** Asks once, on a connection of its own. `read` makes the result of a good answer. */
const post = (address, body, read, signal) => new Promise((resolve, reject) => {
  const answered = ({ statusCode, headers }, text) => {
    if (statusCode === 200) return read(text, headers);
    const { error, sent } = decoded(text) ?? {};
    const known = CODES.includes(error?.code);
    // Only the sender knows that nothing was sent. Whatever does not say so may have been.
    throw Object.assign(new Failure(known ? error.code : "unavailable"), { unsent: known && sent === false });
  };
  http.request(address, { method: "POST", agent: false, signal, headers: { "Content-Type": "application/json" } }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (data) => {
      text += data;
      if (text.length > LIMITS.envelope) { reject(new Failure("invalid_reply")); response.destroy(); }
    }).on("error", reject).on("end", () => { try { resolve(answered(response, text)); } catch (error) { reject(error); } });
  }).on("error", reject).end(JSON.stringify(body));
});

/** Gives the envelope for a step of the plan, and the receipt to acknowledge it with. */
export const askSender = (address = "http://sender:8091/send") => ({ step, sha256, text }, signal) => post(address, { step, sha256 }, (body, headers) => {
  const envelope = envelopeOf(body, text);
  const receipt = headers["x-copilot-receipt"];
  if (!envelope || !isReceipt(receipt)) throw new Failure("invalid_reply");
  return { envelope, receipt };
}, signal);

/** Tells it that the page has the answer to a step. This asks no provider. */
export const tellSender = (address = "http://sender:8091/received") => ({ step, sha256, receipt }, signal) => post(address, { step, sha256, receipt }, (body) => {
  const said = decoded(body);
  if (!has(said, ["version", "acknowledged"]) || said.version !== 1 || said.acknowledged !== step) throw new Failure("unavailable");
  return { version: 1, acknowledged: step };
}, signal);
