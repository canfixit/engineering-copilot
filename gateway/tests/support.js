// SPDX-License-Identifier: Apache-2.0
// A gateway on a free local port, with a transport that records what it is given and sends nothing.
import http from "node:http";
import { createGateway } from "../src/server.js";
import { provider } from "../src/openai.js";

// Made up, and unlike the form of a real one on purpose.
export const KEY = "canary-credential-that-opens-nothing";
export const ROUTE = "/copilot/v1/interpret";
export const TEXT = "Set the angle of attack to 5 degrees.";
const SLOTS = {
  angle_of_attack: null, freestream_velocity: null, density: null, kinematic_viscosity: null, chord: null, span: null, mesh: null,
};
export const envelope = (of = {}) => ({
  version: 1, intent: "suggest", slots: { ...SLOTS, angle_of_attack: { start: 27, end: 36 } }, field: null, reason: null, topic: null, ...of,
});
export const slots = (of = {}) => ({ ...SLOTS, ...of });

// Synthetic provider extraction, derived from the expected internal answer.
export function wire(value = envelope(), text = TEXT) {
  return { ...value, slots: Object.fromEntries(Object.entries(value.slots).map(([name, span]) =>
    [name, span && { quote: text.slice(span.start, span.end) }])) };
}

/** A completed response in the shape of the API reference, with the fields that echo the request. */
export const completed = (text, of = {}) => ({
  id: "resp_test", object: "response", created_at: 1, status: "completed", error: null, incomplete_details: null,
  instructions: "echo", max_output_tokens: 1024, model: "gpt-5.4-mini-2026-03-17",
  output: [{ type: "message", id: "msg_test", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [], logprobs: [] }] }],
  store: false, tools: [], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }, ...of,
});
/** What a transport answers with. `body` is an object, or the parts of a body. */
export const reply = (body, status = 200, headers = { "content-type": "application/json" }) => ({
  status, headers, body: Array.isArray(body) ? body : [Buffer.from(JSON.stringify(body))],
});

/** `answer` is a reply, or a function of the request and the signal. */
export async function start(t, answer = reply(completed(JSON.stringify(wire()))), options = {}) {
  const sent = [], logs = [];
  const transport = async (request, signal) => {
    sent.push(request);
    return typeof answer === "function" ? answer(request, signal) : answer;
  };
  const server = createGateway({ mode: "fake", ask: provider(transport, KEY), log: (entry) => logs.push(entry), ...options });
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  /** Sends exactly these headers. A value that is a list is sent as repeated headers. */
  const send = ({ method = "POST", path = ROUTE, headers = {}, body = JSON.stringify({ version: 1, text: TEXT }), signal } = {}) =>
    new Promise((resolve, reject) => {
      const all = { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/json", ...headers };
      const raw = Object.entries(all).flatMap(([name, value]) => (value === undefined ? [] : [value].flat().flatMap((one) => [name, one])));
      const request = http.request({
        host: "127.0.0.1", port, method, path, agent: false, setHost: false, signal,
        headers: [...raw, "Content-Length", String(Buffer.byteLength(body))],
      }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (data) => { text += data; })
          .on("end", () => { resolve({ status: response.statusCode, headers: response.headers, text }); });
      });
      request.on("error", reject).end(body);
    });
  const ask = (text) => send({ body: JSON.stringify({ version: 1, text }) });
  return { sent, logs, port, send, ask };
}
/** The code of an error. Node itself answers a request without a host, and says nothing. */
export const code = ({ text }) => (text === "" ? undefined : JSON.parse(text).error?.code);
