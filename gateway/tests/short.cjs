// SPDX-License-Identifier: Apache-2.0
// Loaded before the sender by scripts/test-gateway.sh: a disk that takes only the beginning of a reservation,
// and reports that as write(2) does, without an error.
const fs = require("node:fs");
const write = fs.writeSync;
fs.writeSync = (file, data, ...rest) => (String(data).includes('"reserved"') ? write(file, String(data).slice(0, 20)) : write(file, data, ...rest));
require("node:module").syncBuiltinESMExports();
