// SPDX-License-Identifier: Apache-2.0
// The gateway to the real provider. It stays off, and does not open the credential, unless
// COPILOT_LIVE is exactly "yes". See docs/adr/0005-responses-gateway.md.
import { readKey } from "./key.js";
import { provider } from "./openai.js";
import { serve } from "./serve.js";
import { send } from "./transport.js";

if (process.env.COPILOT_LIVE === "yes") {
  const { key, problem } = readKey("/run/secrets/openai_api_key");
  if (problem) console.log(JSON.stringify({ outcome: "no credential", problem }));
  serve("live", key && provider(send, key));
} else serve("disabled");
