// SPDX-License-Identifier: Apache-2.0
// The opt-in provider of docs/adr/0005-responses-gateway.md. This is the only module of the assistant
// that uses the network, for one fixed request to the gateway on this computer. It has no credential.
import { GATEWAY, type Outcome, type Provider, Unavailable } from "./contract";

type Cause = Extract<Outcome, { kind: "unavailable" }>["cause"];
/** The codes of gateway/README.md that a person can do something about. Its words are not shown. */
const CAUSES = new Map<unknown, Cause>([
  ["timeout", "timeout"], ["incomplete", "invalid"], ["invalid_reply", "invalid"], ["refused", "refused"],
  ["busy", "busy"], ["budget_spent", "spent"], ["disabled", "disabled"], ["not_configured", "disabled"],
]);

const outbound = (text: string) => JSON.stringify({ version: 1, text });

export const openai: Provider = {
  name: `OpenAI, model ${GATEWAY.model}, through the gateway on this computer`,
  outbound,
  interpret: async ({ text }, signal, heard) => {
    // The mode stays "cors", the default, for the reason that is given in client.ts.
    const response = await fetch(GATEWAY.route, {
      method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, body: outbound(text),
      signal, credentials: "omit", redirect: "error", cache: "no-store",
    });
    const mode = response.headers.get("X-Copilot-Mode");
    const known = mode === "live" || mode === "fake";
    if (known) heard?.(mode);
    if (response.ok) {
      if (response.status !== 200 || !known) throw new Unavailable("invalid");
      return response.text();
    }
    const { error } = await response.json() as { error?: { code?: unknown } };
    throw new Unavailable(CAUSES.get(error?.code) ?? "offline");
  },
};
