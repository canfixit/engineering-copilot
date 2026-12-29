// SPDX-License-Identifier: Apache-2.0
// Makes the approval of one rehearsal, once, in an empty directory. There is no command that undoes it.
import { refuseRoot } from "../src/serve.js";
import { provision } from "./ledger.js";

refuseRoot();
try {
  console.log(provision("/ledger"));
} catch {
  console.error("Nothing was made. The ledger has to be an empty directory that this user can write.");
  process.exit(1);
}
