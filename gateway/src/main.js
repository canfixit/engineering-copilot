// SPDX-License-Identifier: Apache-2.0
// The gateway. In a rehearsal it asks the sender of docs/adr/0006-rehearsal-sender.md, and never opens a
// credential. Otherwise it stays off, and does not open the credential, unless COPILOT_LIVE is exactly
// "yes". See docs/adr/0005-responses-gateway.md. No Compose file gives it a way out.
import { readKey } from "./key.js";
import { provider } from "./openai.js";
import { askSender, tellSender } from "./sender.js";
import { serve } from "./serve.js";
import { send } from "./transport.js";

if (process.env.COPILOT_REHEARSAL === "yes") serve("rehearsal", askSender(), tellSender());
else if (process.env.COPILOT_LIVE === "yes") {
  const { key, problem } = readKey("/run/secrets/openai_api_key");
  if (problem) console.log(JSON.stringify({ outcome: "no credential", problem }));
  serve("live", key && provider(send, key));
} else serve("disabled");
