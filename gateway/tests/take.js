// SPDX-License-Identifier: Apache-2.0
// A gateway that asks the sender for step 1, gets the whole answer, and is gone before the page hears of it.
import { readFileSync } from "node:fs";
import http from "node:http";

const { requests: [{ sha256 }] } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
http.request("http://sender:8091/send", { method: "POST", agent: false, headers: { "Content-Type": "application/json" } }, (response) => {
  let text = "";
  response.setEncoding("utf8").on("data", (data) => { text += data; })
    .on("end", () => { console.log(`${response.statusCode} ${JSON.parse(text).intent}, and then gone`); process.exit(); });
}).end(JSON.stringify({ step: 1, sha256 }));
