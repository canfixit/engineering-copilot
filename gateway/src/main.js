// SPDX-License-Identifier: Apache-2.0
// The gateway. It asks the sender of docs/adr/0006-rehearsal-sender.md, or with COPILOT_LIVE exactly "yes" that of
// docs/adr/0007-live-sender.md. Otherwise it is off. It never has a credential or a way out.
import { askSender, tellSender } from "./sender.js";
import { serve } from "./serve.js";

if (process.env.COPILOT_REHEARSAL === "yes") serve("rehearsal", askSender(), tellSender());
else if (process.env.COPILOT_LIVE === "yes") serve("live", askSender(), tellSender());
else serve("disabled");
