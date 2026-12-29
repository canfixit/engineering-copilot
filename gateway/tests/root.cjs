// SPDX-License-Identifier: Apache-2.0
// Loaded before a program by key.test.js: it believes to be the user TEST_USER. What it opens of the places that a container
// has for it is printed and not opened, and it listens nowhere.
const fs = require("node:fs");
process.getuid = () => Number(process.env.TEST_USER);
for (const name of ["openSync", "readdirSync"]) {
  const real = fs[name];
  fs[name] = (path, ...rest) => {
    if (!/^\/(run|ledger)(\/|$)/.test(String(path))) return real(path, ...rest);
    console.log(`opens ${path}`);
    throw new Error("ENOENT");
  };
}
require("node:net").Server.prototype.listen = () => { process.exit(3); };
require("node:module").syncBuiltinESMExports();
