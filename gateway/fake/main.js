// SPDX-License-Identifier: Apache-2.0
// The same gateway with made-up answers, for browser checks. This image has no use for a credential.
import { provider } from "../src/openai.js";
import { serve } from "../src/serve.js";
import { fake } from "./transport.js";

serve("fake", provider(fake, "fake-credential-of-the-stand-in"));
