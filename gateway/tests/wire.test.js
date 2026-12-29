// SPDX-License-Identifier: Apache-2.0
// What goes to the provider, and what comes back to the page.
import assert from "node:assert/strict";
import test from "node:test";
import { envelope, KEY, start, TEXT } from "./support.js";

test("one request goes out exactly as agreed, and the envelope comes back", async (t) => {
  const gateway = await start(t);
  const answer = await gateway.ask(TEXT);
  assert.equal(answer.status, 200);
  assert.deepEqual(JSON.parse(answer.text), envelope());
  assert.equal(answer.headers["content-type"], "application/json");
  assert.equal(answer.headers["cache-control"], "no-store");
  assert.equal(answer.headers["x-copilot-mode"], "fake");

  assert.equal(gateway.sent.length, 1);
  const [{ url, method, headers, body, ...rest }] = gateway.sent;
  assert.deepEqual(rest, {});
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(method, "POST");
  assert.deepEqual(headers, {
    Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)),
    Accept: "application/json", "Accept-Encoding": "identity",
  });
  const { instructions, text, ...fields } = JSON.parse(body);
  // Closed: no tools, conversation, metadata or identifier of the person.
  assert.deepEqual(fields, {
    model: "gpt-5.4-mini", input: TEXT, reasoning: { effort: "none" }, max_output_tokens: 1024,
    store: false, stream: false, background: false, truncation: "disabled",
  });
  assert.ok(instructions.length > 0 && !instructions.includes(TEXT));
  assert.deepEqual(Object.keys(text), ["format"]);
  const { schema, ...format } = text.format;
  assert.deepEqual(format, { type: "json_schema", name: "copilot_envelope_v1", strict: true });
  const nullable = (values) => ({ type: ["string", "null"], enum: [...values, null] });
  const fieldsOfForm = ["angle_of_attack", "freestream_velocity", "density", "kinematic_viscosity", "chord", "span", "mesh"];
  const closed = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
  assert.deepEqual(schema, {
    ...closed({
      version: { type: "integer", enum: [1] },
      intent: { type: "string", enum: ["suggest", "clarify", "refuse", "explain"] },
      slots: closed(Object.fromEntries(fieldsOfForm.map((name) => [name, { anyOf: [{ $ref: "#/$defs/span" }, { type: "null" }] }]))),
      field: nullable(fieldsOfForm),
      reason: nullable(["missing", "unit", "ambiguous", "unsupported", "unsafe"]),
      topic: nullable(["template", "run", "assessment", "evidence", "comparison"]),
    }),
    $defs: { span: closed({ start: { type: "integer" }, end: { type: "integer" } }) },
  });
});
