// SPDX-License-Identifier: Apache-2.0
// Sends approved steps to the gateway as the proxy would, one after another, and acknowledges a right answer as the page
// would: "2", or "1x20" for twenty at the same moment. "stale:1" acknowledges with a receipt that is made up. "text:…" sends step 1 with other words, and "usual:…" a request of the usual assistant. "lost:1" is a
// step whose answer arrives at the proxy, and never in the page. With MODE=live it asks as the page of a live gateway.
// "other:1" is a step as the page of the other mode sends it.
import { readFileSync } from "node:fs";
import http from "node:http";

const { requests } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
const MODE = process.env.MODE ?? "rehearsal";
const bodyOf = (step, more, live = MODE === "live") =>
  JSON.stringify({ version: 1, text: requests[step - 1].text, step, sha256: requests[step - 1].sha256, ...(live && { mode: "live" }), ...more });
const ask = (body) => new Promise((resolve) => {
  http.request("http://copilot:8090/copilot/v1/interpret", {
    method: "POST", agent: false, headers: { Host: "localhost:8080", Origin: "http://localhost:8080", "Content-Type": "application/json" },
  }, (response) => {
    let text = "";
    response.setEncoding("utf8").on("data", (data) => { text += data; }).on("end", () => {
      const { error, intent } = JSON.parse(text);
      resolve({ said: `${response.statusCode} ${response.headers["x-copilot-mode"]} ${error?.code ?? intent ?? "acknowledged"}`, receipt: response.headers["x-copilot-receipt"] });
    });
  }).on("error", ({ code }) => { resolve({ said: `none ${code}` }); }).end(body);
});
const acknowledge = (step, receipt) => ask(JSON.stringify({ version: 1, step, sha256: requests[step - 1].sha256, receipt }));
async function send(body) {
  const { said, receipt } = await ask(body);
  if (!receipt) return said;
  const { said: then } = await acknowledge(JSON.parse(body).step, receipt);
  return then === `200 ${MODE} acknowledged` ? said : `${said}, and then ${then}`;
}

for (const what of process.argv.slice(2)) {
  const [, step, times] = /^(\d)(?:x(\d+))?$/.exec(what) ?? [];
  if (times) {
    const answers = await Promise.all(Array.from({ length: Number(times) }, () => send(bodyOf(Number(step)))));
    const answered = answers.filter((one) => one.startsWith("200 ")).length;
    const refused = answers.filter((one) => /^(429 \w+ busy|409 \w+ (stopped|out_of_order))$/.test(one)).length;
    console.log(`${answered} answered ${refused} refused`);
  } else if (step) console.log(await send(bodyOf(Number(step))));
  else if (what.startsWith("lost:")) console.log(`${(await ask(bodyOf(Number(what.slice(5))))).said}, and then lost`);
  else if (what.startsWith("stale:")) console.log((await acknowledge(Number(what.slice(6)), "0".repeat(64))).said);
  else if (what.startsWith("other:")) console.log(await send(bodyOf(Number(what.slice(6)), {}, MODE !== "live")));
  else if (what.startsWith("text:")) console.log(await send(bodyOf(1, { text: what.slice(5) })));
  else console.log(await send(JSON.stringify({ version: 1, text: what.slice("usual:".length) })));
}
