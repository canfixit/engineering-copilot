// SPDX-License-Identifier: Apache-2.0
// The opt-in providers of docs/adr/0005-responses-gateway.md and docs/adr/0006-rehearsal-sender.md. This is the
// only module of the assistant that uses the network, for one fixed request to the gateway on this computer. It
// has no credential.
import { GATEWAY, type Mode, type Outcome, type Provider, REHEARSAL, Unavailable } from "./contract";

type Cause = Extract<Outcome, { kind: "unavailable" }>["cause"];
/** The codes of gateway/README.md that a person can do something about. Its words are not shown. */
const CAUSES = new Map<unknown, Cause>([
  ["timeout", "timeout"], ["incomplete", "invalid"], ["invalid_reply", "invalid"], ["refused", "refused"],
  ["busy", "busy"], ["budget_spent", "spent"], ["disabled", "disabled"], ["not_configured", "disabled"],
  ["not_approved", "unapproved"], ["out_of_order", "order"], ["stopped", "stopped"],
]);

/** `modes` are the only ones that an answer may have. */
const through = (name: string, modes: readonly Mode[], outbound: (text: string) => string): Provider => ({
  name,
  outbound,
  interpret: async ({ text }, signal, heard) => {
    // The mode stays "cors", the default, for the reason that is given in client.ts.
    const response = await fetch(GATEWAY.route, {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: outbound(text),
      signal, credentials: "omit", redirect: "error", cache: "no-store",
    });
    const said = response.headers.get("X-Copilot-Mode");
    const mode = modes.find((one) => one === said);
    if (mode) heard?.(mode);
    if (response.ok) {
      if (response.status !== 200 || !mode) throw new Unavailable("invalid");
      return response.text();
    }
    const { error } = await response.json() as { error?: { code?: unknown } };
    throw new Unavailable(CAUSES.get(error?.code) ?? "offline");
  },
});

export const openai = through(`OpenAI, model ${GATEWAY.model}, through the gateway on this computer`, ["live", "fake"],
  (text) => JSON.stringify({ version: 1, text }));

/** The approved request with exactly these words, if there is one. */
export const approved = (text: string) => REHEARSAL.find((one) => one.text === text);

export const rehearsal = through("a local stand-in for OpenAI, through the gateway and a sender on this computer", ["rehearsal"], (text) => {
  const found = approved(text);
  if (!found) throw new Unavailable("unapproved");
  return JSON.stringify({ version: 1, text, step: found.step, sha256: found.sha256 });
});
