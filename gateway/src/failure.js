// SPDX-License-Identifier: Apache-2.0
// Everything that can go wrong, in fixed words. No text of a request, a provider or an exception.

const FAILURES = {
  invalid_request: [400, "Send version 1 and a text of at most 4096 bytes."],
  cross_origin_refused: [403, "Only a page of this address can ask."],
  not_approved: [403, "Only the three approved requests can be sent, each as it was reviewed."],
  not_found: [404, "There is nothing here."],
  method_not_allowed: [405, "Use POST."],
  out_of_order: [409, "This is not the next approved request, or it was already sent."],
  stale_receipt: [409, "This is not the receipt of the last answer. Nothing was recorded."],
  stopped: [409, "The approved requests have stopped. Nothing more is sent."],
  too_large: [413, "The request is too large."],
  json_required: [415, "Send one Content-Type, application/json."],
  misdirected: [421, "Use localhost or 127.0.0.1 with a valid port."],
  busy: [429, "Another request is being answered."],
  budget_spent: [429, "The number of requests until a restart is used up."],
  cancelled: [499, "The request was cancelled."],
  unavailable: [502, "The provider did not answer."],
  refused: [502, "The provider refused to answer."],
  incomplete: [502, "The provider's answer was cut off."],
  invalid_reply: [502, "The provider's answer was not valid."],
  disabled: [503, "The provider is not enabled."],
  not_configured: [503, "The provider has no usable credential."],
  timeout: [504, "The provider did not answer in time."],
};

export class Failure extends Error {
  /** @param upstream the HTTP status of the provider, for the log only */
  constructor(code, upstream) {
    const [status, message] = FAILURES[code];
    super(message);
    Object.assign(this, { code, status, upstream });
  }
}
