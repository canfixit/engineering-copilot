// SPDX-License-Identifier: Apache-2.0
// Asks as the proxy will, once for each argument, and prints the status, the mode and the answer.
import http from "node:http";

for (const text of process.argv.slice(2)) {
  await new Promise((resolve) => {
    http.request("http://copilot:8090/copilot/v1/interpret", {
      method: "POST", agent: false,
      headers: { Host: "localhost:8080", Origin: "http://localhost:8080", "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
    }, (response) => {
      let body = "";
      response.setEncoding("utf8").on("data", (data) => { body += data; }).on("end", () => {
        console.log(response.statusCode, response.headers["x-copilot-mode"], JSON.parse(body).error?.code ?? body);
        resolve();
      });
    }).on("error", ({ code }) => { console.log("none", code); resolve(); }).end(JSON.stringify({ version: 1, text }));
  });
}
