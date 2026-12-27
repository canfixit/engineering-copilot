// SPDX-License-Identifier: Apache-2.0
// The operations of ADR 0002 that change a record, against recorded answers of the API.
import { expect, test } from "vitest";

import {
  type Answered,
  approveProposal,
  authoriseExecution,
  cancelExecution,
  createCase,
  createProject,
  createProposal,
  isUncertain,
  loadExecution,
  loadExecutionEvents,
  loadExecutions,
  loadPlan,
  loadProposals,
  loadTemplates,
  queueExecution,
  rejectExecution,
  rejectProposal,
  requestExecution,
  type Sending,
  validateProposal,
} from "../src/api/client";
import { answered, bodyOf, EXCHANGES, failed, LIST, page, serve, withWorkflow, writes } from "./api";
import { attemptIn, DONE, planIn } from "./attempts";

const signal = new AbortController().signal;
const sending: Sending = { key: "2b0a3a36-4b6e-4d0c-a5df-0b9b3a1f8d11", signal };
const P = (bodyOf("proposalApproved") as { id: string }).id;
const R = (bodyOf("proposalRejected") as { id: string }).id;
const E = (bodyOf("execution") as { id: string }).id;
const SHA = "113885156bacef2a3c7c454a99df40eaaf602cc2a7d4597b44da9b1f934f1a2d";

// Target, body and success status are those of the table in docs/adr/0002-workbench-workflow.md.
const project = { name: "Wing section study", description: "Recorded for the interface tests" };
const { project_id, template_id } = bodyOf("case") as { project_id: string; template_id: string };
const newCase = { project_id, template_id, name: "Section at two angles" };
const proposal = {
  case_id: (bodyOf("case") as { id: string }).id,
  parameters: { angle_of_attack: { value: 5, unit: "deg" as const } },
};
const execution = bodyOf("execution") as object;
// These were recorded in another installation, with the stub.
const { authorise, reject, queue, cancel } = DONE;
const [A, B] = [attemptIn("authorised").id, attemptIn("rejected").id];
const table: [string, () => Promise<Answered<unknown>>, string, object, number, unknown][] = [
  ["createProject", () => createProject(project, sending), "/projects", project, 201, bodyOf("project")],
  ["createCase", () => createCase(newCase, sending), "/cases", newCase, 201, bodyOf("case")],
  ["createProposal", () => createProposal(proposal, sending), "/proposals", proposal, 201, bodyOf("proposalApproved")],
  ["validateProposal", () => validateProposal(P, sending), `/proposals/${P}/validate`, {}, 200, bodyOf("validate-approved")],
  ["approveProposal", () => approveProposal(P, { configuration_sha256: SHA }, sending),
    `/proposals/${P}/approve`, { configuration_sha256: SHA }, 200, bodyOf("approve-approved")],
  ["rejectProposal", () => rejectProposal(R, { configuration_sha256: SHA, comment: "No" }, sending),
    `/proposals/${R}/reject`, { configuration_sha256: SHA, comment: "No" }, 200, bodyOf("reject-rejected")],
  ["requestExecution", () => requestExecution({ proposal_id: P }, sending), "/executions", { proposal_id: P }, 201, execution],
  ["authoriseExecution", () => authoriseExecution(A, authorise.request, sending),
    `/executions/${A}/authorise`, authorise.request, 200, authorise.body],
  ["rejectExecution", () => rejectExecution(B, reject.request, sending),
    `/executions/${B}/reject`, reject.request, 200, reject.body],
  ["queueExecution", () => queueExecution(A, sending), `/executions/${A}/queue`, {}, 200, queue.body],
  ["cancelExecution", () => cancelExecution(A, cancel.request, sending), `/executions/${A}/cancel`, cancel.request, 200, cancel.body],
];

test.each(table)("%s sends one JSON request with its key", async (_, send, path, body, status, answer) => {
  serve({ [`POST ${path}`]: { status, body: answer } });
  expect(await send()).toEqual({ value: answer, replayed: false });
  expect(writes).toHaveLength(1);
  const [{ init, ...sent }] = writes as [typeof writes[0] & object];
  expect({ ...sent, body: JSON.parse(sent.body) as unknown }).toEqual({ path, key: sending.key, body });
  expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error" });
  // With the page's no-referrer policy, a browser sends "Origin: null" in any other mode.
  expect(init.mode ?? "cors").toBe("cors");
});

test.each(table)("%s accepts only its own success", async (_, send, path, __, status, answer) => {
  const other = { ...answer as object, id: "00000000-0000-4000-8000-000000000000", case_id: P, project_id: P, proposal_id: E };
  const wrong = [
    { status: status === 200 ? 201 : 200, body: answer },
    { status, body: {} },
    { status, body: { ...answer as object, id: "1" } },
    // An answer about another record. A new project has nothing it could be compared with.
    ...(path === "/projects" ? [] : [{ status, body: other }]),
    new Response("<html>", { status }),
  ];
  for (const response of wrong) {
    serve({ [`POST ${path}`]: response });
    const error: unknown = await send().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "unexpected_response" });
    expect(isUncertain(error)).toBe(true);
  }
});

test("an answer with another decision, or about another configuration, is no success", async () => {
  const [approved, other] = [bodyOf("approve-approved") as { decision: object }, "0".repeat(64)];
  for (const decision of [null, { ...approved.decision, decision: "rejected" }, { ...approved.decision, configuration_sha256: other }]) {
    serve({ [`POST /proposals/${P}/approve`]: { status: 200, body: { ...approved, decision } } });
    const error: unknown = await approveProposal(P, { configuration_sha256: SHA }, sending).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "unexpected_response" });
    expect(isUncertain(error)).toBe(true);
  }
});

test("a check has to come back as invalid with its reasons, or as a configuration to review", async () => {
  const invalid = bodyOf("validate-invalid") as { id: string; validation: object };
  const waiting = bodyOf("validate-approved") as { validation: object };
  const REASON = {
    category: "unsupported_configuration", code: "unsupported_value", field: "angle_of_attack",
    message: "Template naca0012 1.0.0 supports angle_of_attack of 0 or 5 deg only.",
  };
  const at = (id: string, body: unknown) => {
    serve({ [`POST /proposals/${id}/validate`]: { status: 200, body } });
    return validateProposal(id, sending).catch((e: unknown) => e);
  };
  expect(await at(invalid.id, invalid)).toEqual({ value: invalid, replayed: false });
  // The API gives a reason about no single field like this.
  const general = { ...invalid, validation: { ...invalid.validation, issues: [{ ...REASON, field: null }] } };
  expect(await at(invalid.id, general)).toEqual({ value: general, replayed: false });
  for (const [id, body] of [
    // The draft itself, as it was before the check, and what only a later decision makes of it.
    [P, bodyOf("proposalApproved")],
    [P, bodyOf("approve-approved")],
    [P, { ...waiting, status: "SUPERSEDED" }],
    [P, { ...waiting, validation: null }],
    [P, { ...waiting, validation: { ...waiting.validation, valid: false } }],
    [P, { ...waiting, differences: null }],
    [P, { ...waiting, proposed_revision: null }],
    [P, { ...waiting, proposed_revision_id: E }],
    [invalid.id, { ...invalid, validation: null }],
    [invalid.id, { ...invalid, validation: { ...invalid.validation, issues: [] } }],
    [invalid.id, { ...invalid, status: "AWAITING_APPROVAL" }],
    // A reason that says nothing, alone or next to the recorded one.
    ...[{}, { ...REASON, message: " " }, { ...REASON, message: null }, { ...REASON, code: "" }, { ...REASON, category: undefined },
      { ...REASON, field: 1 }].flatMap((issue) => [[issue], [REASON, issue]].map((issues) =>
      [invalid.id, { ...invalid, validation: { ...invalid.validation, issues } }] as const)),
  ] as const) {
    const error = await at(id, body);
    expect(error).toMatchObject({ code: "unexpected_response" });
    expect(isUncertain(error)).toBe(true);
  }
});

// The input files of every configuration of the template, as in the recorded answers.
const FILES = [
  "0/U", "0/k", "0/nut", "0/omega", "0/p", "constant/transportProperties", "constant/turbulenceProperties",
  "proposal.json", "system/blockMeshDict", "system/controlDict", "system/fvSchemes", "system/fvSolution",
];
test.each(FILES)("a configuration without a usable hash of %s is no result of a check, and the same request recovers it", async (file) => {
  const complete = bodyOf("validate-approved");
  for (const hash of [undefined, null, "", "ab"]) {
    const body = bodyOf("validate-approved") as { proposed_revision: { configuration: { input_sha256: Record<string, unknown> } } };
    body.proposed_revision.configuration.input_sha256[file] = hash;
    serve({ [`POST /proposals/${P}/validate`]: { status: 200, body } });
    const error: unknown = await validateProposal(P, sending).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "unexpected_response" });
    expect(isUncertain(error)).toBe(true);
  }
  serve({ [`POST /proposals/${P}/validate`]: { status: 200, body: complete } });
  expect((await validateProposal(P, sending)).value).toEqual(complete);
  expect(writes[0]?.key).toBe(sending.key);
});

/** The path of every value in `of`, down to the numbers and words. */
const pathsIn = (of: unknown, above: string[] = []): string[][] => typeof of === "object" && of !== null
  ? Object.entries(of).flatMap(([name, value]) => pathsIn(value, [...above, name])) : [above];
test("a check that lost any recorded value of the configuration, or of a warning, is no success", async () => {
  type Answer = { proposed_revision: { configuration: object }; validation: { warnings: object[] } };
  const parts = [(of: Answer) => of.proposed_revision.configuration, (of: Answer) => of.validation.warnings];
  const accepted: string[] = [];
  let tried = 0;
  for (const part of parts) for (const path of pathsIn(part(bodyOf("validate-approved") as Answer))) {
    const body = bodyOf("validate-approved") as Answer;
    const last = path.at(-1) ?? "";
    const holder = path.slice(0, -1).reduce((of, name) => (of as Record<string, object>)[name] ?? {}, part(body)) as Record<string, unknown>;
    // Without a field, a warning about nothing in particular says so with null.
    if (holder[last] === null) continue;
    holder[last] = undefined;
    serve({ [`POST /proposals/${P}/validate`]: { status: 200, body } });
    const outcome: unknown = await validateProposal(P, sending).catch((e: unknown) => e);
    if (!isUncertain(outcome) || !(outcome instanceof Error)) accepted.push(path.join("/"));
    tried += 1;
  }
  expect(accepted).toEqual([]);
  expect(tried).toBeGreaterThan(60);
});

test("an answer about another plan, decision or state of an execution is no success", async () => {
  const { authorisation } = authorise.body;
  const other = "0".repeat(64);
  for (const [path, send, answer] of [
    ["authorise", () => authoriseExecution(A, authorise.request, sending), { ...authorise.body, authorisation: null }],
    ["authorise", () => authoriseExecution(A, authorise.request, sending), { ...authorise.body, plan_sha256: other }],
    ["authorise", () => authoriseExecution(A, authorise.request, sending),
      { ...authorise.body, authorisation: { ...authorisation, plan_sha256: other } }],
    ["authorise", () => authoriseExecution(A, authorise.request, sending),
      { ...authorise.body, authorisation: { ...authorisation, decision: "rejected" } }],
    ["authorise", () => authoriseExecution(A, authorise.request, sending), { ...authorise.body, status: "QUEUED" }],
    ["queue", () => queueExecution(A, sending), authorise.body],
    ["cancel", () => cancelExecution(A, {}, sending), queue.body],
  ] as const) {
    serve({ [`POST /executions/${A}/${path}`]: { status: 200, body: answer } });
    const error: unknown = await send().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "unexpected_response" });
    expect(isUncertain(error)).toBe(true);
  }
});

test.each([
  ["validate", () => validateProposal(P, sending), `/proposals/${P}/validate`, (bodyOf("validate-approved") as object)],
  ["queue", () => queueExecution(A, sending), `/executions/${A}/queue`, queue.body],
])("%s sends the JSON object {}, never an empty body", async (_, send, path, answer) => {
  serve({ [`POST ${path}`]: { status: 200, body: answer } });
  await send();
  expect(writes.map((w) => [w.path, w.body])).toEqual([[path, "{}"]]);
  expect(new Headers(writes[0]?.init.headers).get("Content-Type")).toBe("application/json");
});

test("a repeated request says that it was replayed", async () => {
  serve({ "POST /projects": answered("projectReplayed") });
  expect(await createProject(project, sending)).toEqual({ value: bodyOf("project"), replayed: true });
});

test("a refusal keeps the API's code, message and details, and is certain", async () => {
  serve({ "POST /projects": answered("projectRefused") });
  const error: unknown = await createProject({ name: " " }, sending).catch((e: unknown) => e);
  expect(error).toMatchObject({
    code: "invalid_request",
    status: 422,
    details: [{ location: ["body", "name"], message: "Value error, must not be blank" }],
  });
  expect(isUncertain(error)).toBe(false);
  // The proxies refuse before they pass anything on.
  serve({ "POST /projects": new Response(null, { status: 405 }) });
  expect(isUncertain(await createProject(project, sending).catch((e: unknown) => e))).toBe(false);
});

test("no answer, a gateway error and a server error leave the outcome unknown", async () => {
  for (const lost of ["offline", new Response("", { status: 502 }), new Response("", { status: 504 }),
    failed(502, "api_unreachable", "The API did not answer."), failed(500, "internal_error", "An internal error occurred.")] as const) {
    serve({ "POST /projects": lost });
    expect(isUncertain(await createProject(project, sending).catch((e: unknown) => e))).toBe(true);
    expect(writes).toHaveLength(1);
  }
});

test("only a canonical ID becomes part of an address, and nothing is sent for another", async () => {
  serve();
  for (const id of ["", "..", P.toUpperCase(), `${P}/approve`, `${P}?x`, P.replaceAll("-", "")]) {
    const error: unknown = await validateProposal(id, sending).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "invalid_id" });
    expect(isUncertain(error)).toBe(false);
  }
  expect(writes).toHaveLength(0);
});

test("proposals are read by case, in full, and never for another case", async () => {
  serve(withWorkflow());
  const proposals = await loadProposals(proposal.case_id, signal);
  expect(proposals.map((p) => p.status)).toEqual(
    ["SUPERSEDED", "INVALID", "REJECTED", "APPROVED", "AWAITING_APPROVAL", "DRAFT"]);
  const path = `/proposals?case_id=${proposal.case_id}&limit=100&offset=0`;
  for (const change of [{ case_id: P }, { id: "1" }, { status: null }, { requested_parameters: [] },
    { validation: { valid: true } }, { differences: {} }, { decision: {} }, { proposed_revision: { id: P } }]) {
    serve({ [path]: page([{ ...proposals[3], ...change }]) });
    await expect(loadProposals(proposal.case_id, signal)).rejects.toMatchObject({ code: "unexpected_response" });
  }
});

test("templates need a definition", async () => {
  serve(withWorkflow());
  const [template] = await loadTemplates("all", signal);
  expect(template).toMatchObject({ id: template_id, key: "naca0012", version: "1.0.0" });
  for (const change of [{ parameters: null }, { capabilities: [] }, { definition_sha256: "x" }, { id: 1 }]) {
    serve({ [`/templates${LIST}`]: page([{ ...template, ...change }]) });
    await expect(loadTemplates("all", signal)).rejects.toMatchObject({ code: "unexpected_response" });
  }
});

test("executions are read with their events, and a plan that is not ready is missing", async () => {
  const answers = withWorkflow();
  serve(answers);
  expect((await loadExecutions(P, signal)).map((e) => e.id)).toEqual([E]);
  expect((await loadExecution(E, signal)).status).toBe("PREPARING");
  expect((await loadExecutionEvents(E, signal)).map((e) => e.to_status)).toEqual(["PREPARING"]);
  expect(await loadPlan(E, signal)).toBeNull();
  const plan = planIn("awaiting");
  serve({ [`/executions/${plan.execution_id}/plan`]: { status: 200, body: plan } });
  expect(await loadPlan(plan.execution_id, signal)).toEqual(plan);
  for (const change of [{ execution_id: P }, { plan_sha256: "x" }, { plan: null }]) {
    serve({ [`/executions/${plan.execution_id}/plan`]: { status: 200, body: { ...plan, ...change } } });
    await expect(loadPlan(plan.execution_id, signal)).rejects.toMatchObject({ code: "unexpected_response" });
  }
  serve({ [`/executions/${E}`]: { status: 200, body: { ...EXCHANGES.execution.body as object, id: P } } });
  await expect(loadExecution(E, signal)).rejects.toMatchObject({ code: "unexpected_response" });
});
