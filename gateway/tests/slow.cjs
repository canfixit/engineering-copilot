// SPDX-License-Identifier: Apache-2.0
// Loaded before the sender by scripts/test-gateway.sh: a disk that takes the whole acknowledgement, needs 5 seconds to
// sync it, and then cannot. Everything of it can be read meanwhile.
const fs = require("node:fs");
const { writeSync: write, fsyncSync: sync } = fs;
let concerned = false;
fs.writeSync = (file, data, ...rest) => { concerned = String(data).includes('"acknowledged"'); return write(file, data, ...rest); };
fs.fsyncSync = (file) => {
  if (!concerned) return sync(file);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  throw new Error("EIO");
};
require("node:module").syncBuiltinESMExports();
