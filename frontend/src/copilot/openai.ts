// SPDX-License-Identifier: Apache-2.0
// The opt-in providers: made-up answers for tests, the rehearsal of docs/adr/0006-rehearsal-sender.md and the live requests
// of docs/adr/0007-live-sender.md. This is the only module of the assistant that uses the network, for one fixed request to
// the gateway on this computer, and for a second one that acknowledges a right answer to an approved step. It has no credential.
import { GATEWAY, type Mode, type Outcome, type Provider, STEPS, Unavailable } from "./contract";
import body from "./outgoing.json";

type Cause = Extract<Outcome, { kind: "unavailable" }>["cause"];
/** The codes of gateway/README.md that a person can do something about. Its words are not shown. */
const CAUSES = new Map<unknown, Cause>([
  ["timeout", "timeout"], ["incomplete", "invalid"], ["invalid_reply", "invalid"], ["refused", "refused"],
  ["busy", "busy"], ["budget_spent", "spent"], ["disabled", "disabled"], ["not_configured", "disabled"], ["invalid_request", "another"],
  ["not_approved", "unapproved"], ["out_of_order", "order"], ["stopped", "stopped"],
]);

// The mode stays "cors", the default, for the reason that is given in client.ts.
const post = async (body: string, signal: AbortSignal) => await fetch(GATEWAY.route, {
  method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body,
  signal, credentials: "omit", redirect: "error", cache: "no-store",
});

/** `only` is the mode that every answer has to have. With `acknowledge`, it also needs a receipt. */
const through = (
  name: string, only: Mode, outbound: (text: string) => string, acknowledge?: (text: string, receipt: string, signal: AbortSignal) => Promise<void>,
): Provider => ({
  name,
  outbound,
  interpret: async ({ text }, signal, heard, owed) => {
    const response = await post(outbound(text), signal);
    const right = response.headers.get("X-Copilot-Mode") === only;
    if (right) heard?.(only);
    if (response.ok) {
      if (response.status !== 200 || !right) throw new Unavailable("invalid");
      if (acknowledge) {
        const receipt = response.headers.get("X-Copilot-Receipt") ?? "";
        if (!/^[0-9a-f]{64}$/.test(receipt) || !owed) throw new Unavailable("invalid");
        owed(() => acknowledge(text, receipt, signal));
      }
      return response.text();
    }
    const { error } = await response.json() as { error?: { code?: unknown } };
    throw new Unavailable(CAUSES.get(error?.code) ?? "offline");
  },
});

/** The gateway of scripts/copilot.sh fake. Every other gateway refuses this body, so it can never reach OpenAI. */
export const synthetic = through("answers made up by the test gateway on this computer", "fake", (text) => JSON.stringify({ version: 1, text }));

/** The approved request with exactly these words, if there is one. */
export const approved = (text: string) => STEPS.find((one) => one.text === text);

const stepOf = (text: string) => {
  const found = approved(text);
  if (!found) throw new Unavailable("unapproved");
  return found;
};

/** What the sender would give the provider, to the last byte: only the words differ from one request to another. */
export const outgoing = (text: string) => JSON.stringify({ ...body, input: text });

/** One approved step, and then its receipt. `more` is what tells the gateway that a person agreed to a live request. */
const stepwise = (name: string, mode: "live" | "rehearsal", more: { mode?: "live" }) => through(name, mode, (text) => {
  const { step, sha256 } = stepOf(text);
  return JSON.stringify({ version: 1, text, step, sha256, ...more });
}, async (text, receipt, signal) => {
  const { step, sha256 } = stepOf(text);
  try {
    const response = await post(JSON.stringify({ version: 1, step, sha256, receipt }), signal);
    if (response.status === 200 && response.headers.get("X-Copilot-Mode") === mode &&
      await response.text() === JSON.stringify({ version: 1, acknowledged: step })) return;
  } catch { /* Nobody knows whether it arrived. */ }
  throw new Unavailable("unreceived");
});

export const rehearsal = stepwise("a local stand-in for OpenAI, through the gateway and a sender on this computer", "rehearsal", {});
export const openai = stepwise(`OpenAI, model ${GATEWAY.model}, through the gateway and a sender on this computer`, "live", { mode: "live" });
