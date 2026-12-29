// SPDX-License-Identifier: Apache-2.0
// Sends approved steps to the gateway as the proxy would, one after another: "2", or "1x20" for twenty at the
// same moment. "text:…" sends step 1 with other words, and "usual:…" a request of the usual assistant.
import { readFileSync } from "node:fs";
import http from "node:http";

const { requests } = JSON.parse(readFileSync(new URL("approved.json", import.meta.url), "utf8"));
const bodyOf = (step, more) => JSON.stringify({ version: 1, text: requests[step - 1].text, step, sha256: requests[step - 1].sha256, ...more });
const send = (body) => new Promise((resolve) => {
  http.request("http://copilot:8090/copilot/v1/interpret", {
    method: "POST", agent: false, headers: { Host: "localhost:8080", Origin: "http://localhost:8080", "Content-Type": "application/json" },
  }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (data) => { text += data; }).on("end", () => {
      const { error, intent } = JSON.parse(text);
      resolve(`${response.statusCode} ${response.headers["x-copilot-mode"]} ${error?.code ?? intent}`);
    });
  }).on("error", ({ code }) => { resolve(`none ${code}`); }).end(body);
});

for (const what of process.argv.slice(2)) {
  const [, step, times] = /^(\d)(?:x(\d+))?$/.exec(what) ?? [];
  if (times) {
    const answers = await Promise.all(Array.from({ length: Number(times) }, () => send(bodyOf(Number(step)))));
    const answered = answers.filter((one) => one.startsWith("200 ")).length;
    const refused = answers.filter((one) => /^(429 rehearsal busy|409 rehearsal (stopped|out_of_order))$/.test(one)).length;
    console.log(`${answered} answered ${refused} refused`);
  } else if (step) console.log(await send(bodyOf(Number(step))));
  else if (what.startsWith("text:")) console.log(await send(bodyOf(1, { text: what.slice(5) })));
  else console.log(await send(JSON.stringify({ version: 1, text: what.slice("usual:".length) })));
}
