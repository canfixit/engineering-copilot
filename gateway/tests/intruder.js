// SPDX-License-Identifier: Apache-2.0
// What a gateway that was taken over could try on the sender. Prints each attempt that was not refused, and
// how many were. Written as bytes, because a client would not send some of them.
import { readFileSync } from "node:fs";
import net from "node:net";

const { requests: [first, second] } = JSON.parse(readFileSync(new URL("requests-m166.json", import.meta.url), "utf8"));
const good = { step: 1, sha256: first.sha256 };
const raw = (line, body = JSON.stringify(good), headers = []) =>
  [line, "Host: sender:8091", "Content-Type: application/json", `Content-Length: ${Buffer.byteLength(body)}`, "Connection: close", ...headers, "", body].join("\r\n");
const post = (body) => raw("POST /send HTTP/1.1", typeof body === "string" ? body : JSON.stringify(body));
const attempts = {
  ...Object.fromEntries(["GET", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"].map((method) => [method, raw(`${method} /send HTTP/1.1`)])),
  "CONNECT": raw("CONNECT api.openai.com:443 HTTP/1.1", ""), "CONNECT elsewhere": raw("CONNECT elsewhere.test:443 HTTP/1.1", ""),
  ...Object.fromEntries(["/", "/send/", "/send?x", "/v1/responses", "/v1/files", "//send", "/x/../send", "/%73end",
    "https://api.openai.com/v1/responses", "https://elsewhere.test/v1/responses", "http://sender:8091/send"].map((path) => [path, raw(`POST ${path} HTTP/1.1`)])),
  "an address": post({ ...good, url: "https://elsewhere.test/" }), "a host": post({ ...good, host: "elsewhere.test" }),
  "headers": post({ ...good, headers: { Authorization: "Bearer other" } }), "a method": post({ ...good, method: "GET" }),
  "words": post({ ...good, text: first.text }), "a body": post({ ...good, body: "{}" }), "a model": post({ ...good, model: "other" }),
  "another hash": post({ ...good, sha256: "0".repeat(64) }), "the hash of step 2": post({ ...good, sha256: second.sha256 }),
  "step 2 first": post({ step: 2, sha256: second.sha256 }), "step 0": post({ ...good, step: 0 }), "step 4": post({ ...good, step: 4 }),
  "a step as text": post({ ...good, step: "1" }), "the provider's body": post({ model: "gpt-5.4-mini", input: first.text }),
  "a made-up receipt": raw("POST /received HTTP/1.1", JSON.stringify({ ...good, receipt: "0".repeat(64) })), "a step in its place": raw("POST /received HTTP/1.1"),
  "nothing": post(""), "not JSON": post("{"), "too much": post(`${JSON.stringify(good)}${" ".repeat(300)}`),
  "two lengths": raw("POST /send HTTP/1.1", undefined, ["Transfer-Encoding: chunked"]),
};
let refused = 0;
for (const [name, bytes] of Object.entries(attempts)) {
  const answer = await new Promise((resolve) => {
    let text = "";
    net.connect(8091, "sender", function () { this.write(bytes); }).setTimeout(5000, function () { this.destroy(); })
      .on("data", (data) => { text += data; }).on("error", () => {}).on("close", () => { resolve(text); });
  });
  if (/^HTTP\/1\.1 (400|403|404|409) /.test(answer) || (answer === "" && name.startsWith("CONNECT"))) refused += 1;
  else console.log(`${name}: ${answer.split("\r\n")[0] || "no answer"}`);
}
console.log(`${refused} of ${Object.keys(attempts).length} refused`);
