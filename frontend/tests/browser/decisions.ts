// SPDX-License-Identifier: Apache-2.0
// Review & Execute in a real Chromium, with a temporary API and an image that has a stub instead
// of the solver: from a new project to a queued attempt, with every decision on the way.
//
// It ends where a person has to type an approval at a terminal. Nothing here types one, and no
// launcher is started. What follows an approval is checked by outcomes.ts.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { Case, Execution, ExecutionEvent, Plan, Project, Proposal, Run, Template } from "../../src/api/client";
import { accessible, base, Browser, check, equal, fits, get, is, known, listed, mode, observe, out, post, report, sleep } from "./browser.ts";

const [, , , , , how = "pointer"] = process.argv;
if (mode !== "isolated" || !["pointer", "keyboard"].includes(how)) throw new Error("Usage: decisions.ts isolated BASE OUT pointer|keyboard");
const keyboard = how === "keyboard";
const MESHING = 180_000;
const NAME = `Synthetic workflow check, ${how}`;
const REQUEST = "Lift at 5 degrees, please.\n<img src=x onerror=alert(1)> $(simpleFoam) \"quoted\"";

const section = (name: string) => `section[aria-label="${name}"]`;
const form = (name: string) => `form[aria-label="${name}"]`;
const PLAN_DECISION = form("Decision about the plan");
const DECISION = form("Decision about the configuration");

const browser = await Browser.open({ writes: true });

// --- What a person does, with the pointer or with the keyboard alone ---

async function activate(name: string, scope = "main"): Promise<void> {
  if (!keyboard) { await browser.click(name, scope); return; }
  const { type } = await browser.tab(name, scope);
  // Each kind of control with the key that a person would press.
  await browser.press(type === "INPUT" ? " " : "Enter");
}

async function type(name: string, text: string, scope: string): Promise<void> {
  if (keyboard) await browser.tab(name, scope);
  else await browser.click(name, scope);
  await browser.send("Input.insertText", { text });
}

async function pick(name: string, option: string, scope: string): Promise<void> {
  const chosen = () => browser.run((wanted, within) => {
    const { controls } = globalThis as unknown as { controls: { find: (name: string, scope: string) => HTMLSelectElement | undefined } };
    return controls.find(wanted, within)?.selectedOptions[0]?.textContent;
  }, name, scope);
  if (keyboard) {
    await browser.tab(name, scope);
    await browser.press("Home");
    for (let i = 0; i < 20 && await chosen() !== option; i += 1) await browser.press("ArrowDown");
  } else await browser.run((wanted, within, text) => {
    // The list of a select is not part of the page, so a pointer cannot be sent to it here.
    const { controls } = globalThis as unknown as { controls: { find: (name: string, scope: string) => HTMLSelectElement | undefined } };
    const select = controls.find(wanted, within);
    const found = [...select?.options ?? []].find((o) => o.textContent === text);
    if (!select || !found) return;
    select.value = found.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, name, scope, option);
  if (await chosen() !== option) throw new Error(`${option} cannot be chosen for ${name}. Chosen: ${await chosen() ?? "nothing"}`);
}

const textOf = (scope: string) => browser.run((of) => document.querySelector<HTMLElement>(of)?.innerText ?? "", scope);
const shows = (scope: string, text: string, time = 30_000) =>
  browser.untilFor(time, `“${text}” in ${scope}`, (of, wanted) => document.querySelector<HTMLElement>(of)?.innerText.includes(wanted) === true, scope, text);
/** Everything was read again since the last outcome, so that a form can be used. */
const settled = () => browser.until("the records", () => !document.body.innerText.includes("The records are being read"));
const query = (name: string) => new URLSearchParams(location.search).get(name) ?? "";
const selected = (name: string) => browser.run(query, name);
const writes = () => browser.asked.filter((r) => r.method !== "GET");
const lastWrite = () => {
  const found = writes().at(-1);
  return found && [found.path, JSON.parse(found.body ?? "null") as unknown];
};

/**
 * Leaves a note for scripts/test-browser.sh, which runs the command that the page shows, on the
 * host and as text that is fixed there. Only the ID comes from here.
 */
let notes = 0;
async function terminal(command: "prepare" | "launch", id: string): Promise<{ exit: string; log: string }> {
  notes += 1;
  const note = `${out}/${notes}`;
  writeFileSync(`${note}.${command}`, `${id}\n`);
  for (const start = Date.now(); !existsSync(`${note}.exit`); await sleep(200))
    if (Date.now() - start > MESHING) throw new Error(`No answer to ${command}`);
  return { exit: readFileSync(`${note}.exit`, "utf8").trim(), log: readFileSync(`${note}.log`, "utf8") };
}

// --- The steps ---

async function newProject(): Promise<string> {
  await browser.open("/?view=review");
  await shows("main", "Choose a project, or create one.");
  check("the page says that it is local and that nobody is authenticated",
    (await textOf("header")).includes("Local development · unauthenticated") && (await textOf("main")).includes("Local development · unauthenticated"));
  await activate("New project", section("Project"));
  await activate("Create project", form("New project"));
  await shows(form("New project"), "Enter a name.");
  is("a form with a problem sends nothing", writes(), []);
  await type("Project name", NAME, form("New project"));
  await activate("Create project", form("New project"));
  await shows(section("Project"), "was recorded.");
  is("a project is created with what was typed, and nothing else", lastWrite(), ["/projects", { name: NAME }]);
  return selected("project");
}

async function newCase(projectId: string): Promise<string> {
  const [template, another] = await listed<Template>("/templates");
  if (!template || another) throw new Error("Exactly one template was expected");
  await activate("New case", section("Case"));
  await type("Case name", "NACA 0012", form("New case"));
  await activate("Create case", form("New case"));
  await shows(section("Case"), "was recorded.");
  is("a case is created in that project, from the API's template", lastWrite(),
    ["/cases", { project_id: projectId, template_id: template.id, name: "NACA 0012" }]);
  await browser.until("the new proposal", () => document.querySelector("form[aria-label='New proposal'] select") !== null);
  const offered = await browser.run(() => [...document.querySelectorAll<HTMLSelectElement>("form[aria-label='New proposal'] select")]
    .map((select) => [...select.options].slice(1).map((o) => o.textContent)));
  const supported = Object.values(template.parameters as Record<string, { supported: (string | number)[] }>).map((p) => p.supported);
  is("the form offers as many parameters and values as the API's template supports",
    offered.map((o) => o.length).sort(), supported.map((s) => s.length).sort());
  observe("offered", offered);
  return selected("workflow_case");
}

async function draft(caseId: string, angle: 0 | 5, request?: string): Promise<string> {
  const before = await selected("proposal");
  await settled();
  await pick("Angle of attack", `${angle}°`, form("New proposal"));
  if (request !== undefined) await type("Original request", request, form("New proposal"));
  await activate("Save as draft", form("New proposal"));
  await browser.until("the new draft", (old) => {
    const id = new URLSearchParams(location.search).get("proposal");
    return id !== null && id !== old && document.querySelector("section[aria-label='Selected proposal'] .heading code")?.textContent === id;
  }, before);
  is(`a draft for ${angle}° has only what was chosen`, lastWrite(), ["/proposals", {
    case_id: caseId, parameters: { angle_of_attack: { value: angle, unit: "deg" } }, ...(request !== undefined && { original_request: request }),
  }]);
  return selected("proposal");
}

async function checkDraft(id: string): Promise<Proposal> {
  await settled();
  await activate("Check this draft", form("Check this draft"));
  await shows(section("Check and decision"), "The API checked proposal");
  is("a check sends {} and nothing else", lastWrite(), [`/proposals/${id}/validate`, {}]);
  await settled();
  return get<Proposal>(`/proposals/${id}`);
}

async function decide(what: "configuration" | "plan", decision: string): Promise<void> {
  const scope = what === "plan" ? PLAN_DECISION : DECISION;
  await settled();
  await pick("Decision", decision, scope);
  await activate(`I reviewed this ${what}`, scope);
}

/** The first configuration: reviewed, then approved in a request whose answer is lost. */
async function approveFirst(caseId: string): Promise<string> {
  const id = await draft(caseId, 5, REQUEST);
  const verbatim = await browser.run(() => {
    const element = document.querySelector("section[aria-label='Selected proposal'] pre.verbatim");
    return { text: element?.textContent, elements: element?.childElementCount };
  });
  is("the original request is kept word for word, and is only text", verbatim, { text: REQUEST, elements: 0 });
  await shows(section("Selected proposal"), "This is a draft. The API has not checked it");
  await accessible(browser, "a draft");

  const proposal = await checkDraft(id);
  const digest = proposal.proposed_revision?.configuration_sha256 ?? "";
  is("a valid proposal waits for a decision", [proposal.status, digest.length], ["AWAITING_APPROVAL", 64]);
  const review = await textOf(section("Configuration review"));
  const warnings = proposal.validation?.warnings as { message: string }[];
  check("the review has the whole configuration hash and every warning of the API",
    review.includes(digest) && warnings.length > 0 && warnings.every(({ message }) => review.includes(message)), { digest, warnings });
  check("the review has reference values, axes and assumptions",
    ["Reference area", "Reynolds number", "Lift axis", "Drag axis", "Assumptions"].every((t) => review.includes(t)), review.slice(0, 900));
  await accessible(browser, "the review of a configuration");
  await fits(browser, "the review of a configuration", { name: "review-configuration-narrow", of: section("Configuration review") });
  await browser.run(() => { document.querySelector("section[aria-label='Configuration review']")?.scrollIntoView(); });
  await browser.screenshot("review-configuration");

  // A confirmation belongs to one decision, and goes with it.
  const sent = writes().length;
  const confirmed = () => browser.run((of) => document.querySelector<HTMLInputElement>(`${of} input[type=checkbox]`)?.checked, DECISION);
  await decide("configuration", "Approve");
  is("the confirmation is given", await confirmed(), true);
  await pick("Decision", "Reject", DECISION);
  is("a confirmation to approve does not count for a rejection", await confirmed(), false);
  await pick("Decision", "Approve", DECISION);
  if (await confirmed()) {
    known("back at the first decision, its earlier confirmation is ticked again", true);
    await activate("I reviewed this configuration", DECISION);
  }
  await activate("Approve this configuration", DECISION);
  await shows(DECISION, "Confirm what you reviewed.");
  is("nothing is decided without a confirmation", writes().length, sent);
  check("the form says that an approval permits no run", (await textOf(DECISION)).includes("It does not permit a solver run"));

  await activate("I reviewed this configuration", DECISION);
  browser.stage = (request) => request.path.endsWith("/approve") ? "lose" : undefined;
  await activate("Approve this configuration", DECISION);
  await shows(section("Check and decision"), "It is not known whether the approval was recorded.");
  await shows(section("Check and decision"), "They have exactly this decision");
  await browser.until("the form for an attempt", (of) => document.querySelector(`${of} button[type=submit]`) !== null, form("Request an attempt"));
  is("while the outcome is open, no attempt can be requested", await browser.run((of) =>
    document.querySelector<HTMLButtonElement>(`${of} button[type=submit]`)?.disabled, form("Request an attempt")), true);
  browser.stage = () => undefined;
  await activate("Send the same request again", section("Check and decision"));
  await shows(section("Check and decision"), "Nothing was recorded twice.");
  const both = writes().slice(sent);
  is("a lost answer is asked for again with the same key, body and hash",
    both.map((r) => [r.path, r.body]), Array(2).fill([`/proposals/${id}/approve`, JSON.stringify({ configuration_sha256: digest })]));
  is("and the key is the same", new Set(both.map((r) => r.headers["Idempotency-Key"])).size, 1);
  const approved = await get<Proposal>(`/proposals/${id}`);
  is("the API has that one approval, by a local label", [approved.status, approved.decision?.decision, approved.decision?.configuration_sha256, approved.decision?.identity_kind],
    ["APPROVED", "approved", digest, "local_development"]);
  await shows(section("Approved configuration"), "The approval does not permit a solver run.");
  is("an approval requests no attempt", await listed<Execution>(`/executions?proposal_id=${id}`), []);
  return id;
}

const status = (text: string, time?: number) => shows(`${section("Selected attempt")} .heading`, text, time);

/** Requested, and prepared at the terminal while the page is only watched. */
async function prepared(proposalId: string, before: string): Promise<{ id: string; plan: Plan }> {
  await settled();
  await activate("Request an attempt", form("Request an attempt"));
  await browser.until("the new attempt", (old) => {
    const id = new URLSearchParams(location.search).get("execution");
    return id !== null && id !== old && document.querySelector("section[aria-label='Selected attempt'] .heading code")?.textContent === id;
  }, before);
  is("a request for an attempt names the proposal only", lastWrite(), ["/executions", { proposal_id: proposalId }]);
  const id = await selected("execution");
  await status("Preparing");
  is("the page shows the command that a person has to run", await browser.run(() =>
    [...document.querySelectorAll("section[aria-label='Selected attempt'] pre.command")].map((e) => e.textContent)), [`scripts/worker.sh prepare ${id}`]);
  const { exit, log } = await terminal("prepare", id);
  is("the attempt is meshed and planned at the terminal, without a solver", [exit, log.includes("No solver is involved.")], ["0", true]);
  await status("Awaiting execution approval", MESHING);
  check("the page finds the plan by itself", true);
  await shows(section("Plan"), "Plan SHA-256");
  await settled();
  return { id, plan: await get<Plan>(`/executions/${id}/plan`) };
}

async function followed(id: string): Promise<void> {
  const events = await listed<ExecutionEvent>(`/executions/${id}/events`);
  const { status: now, status_detail: detail } = await get<Execution>(`/executions/${id}`);
  await browser.until("every event", (count) => document.querySelectorAll("section[aria-label='Attempt events'] tbody > tr").length === count, events.length);
  const rows = await browser.run(() => [...document.querySelectorAll("section[aria-label='Attempt events'] tbody > tr")]
    .map((row) => row.querySelector("th")?.textContent.toUpperCase().replaceAll(" ", "_")));
  is(`the page has every event of the attempt in order, up to ${now}`, rows, events.map((e) => e.to_status));
  observe(`attempt ${id}`, { status: now, detail, events: events.map((e) => [e.to_status, e.actor]) });
}

async function firstAttempt(proposalId: string): Promise<string> {
  const { id, plan } = await prepared(proposalId, "");
  const review = await textOf(section("Plan"));
  const document_ = plan.plan as { result_statement: string; result_origin: string; still_required: string; inputs: { manifest_sha256: string }; mesh: { sha256: string }; image: string; code: { sha256: string } };
  check("the plan in view is this attempt's, with every complete hash",
    [id, plan.plan_sha256, document_.inputs.manifest_sha256, document_.mesh.sha256, document_.image, document_.code.sha256].every((h) => review.includes(h)), review.slice(0, 900));
  check("the plan says that the result will be synthetic, and that a typed approval is still required",
    document_.result_origin === "synthetic" && review.includes(document_.result_statement) && review.includes(document_.still_required), document_);
  observe("plan", { execution: id, sha256: plan.plan_sha256, statement: document_.result_statement, stillRequired: document_.still_required });
  await accessible(browser, "the review of a plan");
  await fits(browser, "the review of a plan", { name: "review-plan-narrow", of: section("Plan") });
  await browser.run(() => { document.querySelector("section[aria-label='Plan']")?.scrollIntoView(); });
  await browser.screenshot("review-plan");

  await decide("plan", "Authorise");
  await activate("Authorise this plan", PLAN_DECISION);
  await status("Authorised");
  is("an authorisation names the plan in view", lastWrite(), [`/executions/${id}/authorise`, { plan_sha256: plan.plan_sha256 }]);
  await shows(section("Request about an attempt"), "This started nothing, and does not replace the approval typed at the terminal.");

  await settled();
  await activate("Queue this attempt", form("Queue this attempt"));
  await status("Queued");
  is("queueing sends {} and nothing else", lastWrite(), [`/executions/${id}/queue`, {}]);
  await shows(section("Selected attempt"), "The workbench cannot give, prepare or replace it.");
  is("the page shows the command that a person has to run, and offers no phrase to copy or send", await browser.run(() => [
    [...document.querySelectorAll("section[aria-label='Selected attempt'] pre.command")].map((e) => e.textContent),
    // Named once, in what the plan says is still required of a person.
    document.body.innerText.match(/RUN [05]/g)?.length,
    [...document.querySelectorAll<HTMLInputElement>("pre, button, input, textarea")].some((e) => /RUN [05]/.test(`${e.textContent} ${e.value}`)),
  ]), [[`scripts/worker.sh run ${id}`], 1, false]);
  await accessible(browser, "a queued attempt");
  await browser.run(() => { document.querySelector("section[aria-label='Selected attempt']")?.scrollIntoView(); });
  await browser.screenshot("review-queued");
  const { exit, log } = await terminal("launch", id);
  check("without a person at a terminal the worker refuses", exit !== "0" && log.includes("Interactive approval required"), { exit, log });
  await browser.click("Refresh", "header");
  await settled();
  const queued = await get<Execution>(`/executions/${id}`);
  is("and the attempt still waits, unclaimed and without a run", [queued.status, queued.worker, queued.run_id], ["QUEUED", null, null]);

  // Reading, going back and loading again send nothing.
  const sent = writes().length;
  const address = await browser.run(() => location.pathname + location.search);
  await browser.click("Compare", "header");
  await browser.click("Inspect", "header");
  await browser.run(() => { history.back(); });
  await browser.run(() => { history.back(); });
  await browser.until("the attempt again", (wanted) => location.pathname + location.search === wanted, address);
  await browser.open(address);
  await status("Queued");
  is("navigation, going back and a reload send no change", writes().length, sent);

  await settled();
  await activate("Cancel this attempt", `${section("Selected attempt")} summary, ${section("Selected attempt")} details`);
  await type("Comment", "Only a check", form("Cancel this attempt"));
  await activate("I want to cancel attempt", form("Cancel this attempt"));
  await activate("Cancel this attempt", form("Cancel this attempt"));
  await status("Cancelled");
  is("a cancellation names the attempt and the reason", lastWrite(), [`/executions/${id}/cancel`, { comment: "Only a check" }]);
  await shows(section("Selected attempt"), "This attempt has ended, and is never launched again.");
  await settled();
  await followed(id);
  return id;
}

async function rejectPlan(proposalId: string, before: string): Promise<string> {
  const { id, plan } = await prepared(proposalId, before);
  check("a retry is another attempt", id !== before);
  await decide("plan", "Reject");
  await activate("Reject this plan", PLAN_DECISION);
  await status("Rejected");
  is("a rejection names the plan in view", lastWrite(), [`/executions/${id}/reject`, { plan_sha256: plan.plan_sha256 }]);
  await settled();
  await followed(id);
  return id;
}

/** Later proposals of the same case: one overtaken by a decision elsewhere, one that replaces the first. */
async function replaceFirst(caseId: string, firstId: string, attemptId: string): Promise<void> {
  const overtaken = await draft(caseId, 0);
  const proposal = await checkDraft(overtaken);
  const digest = proposal.proposed_revision?.configuration_sha256 ?? "";
  await browser.until("the values that change", () => document.querySelector("section[aria-label='Configuration review'] caption") !== null);
  const changed = await browser.run(() => [...document.querySelectorAll("table")]
    .find((t) => t.caption?.textContent === "Values that change")?.innerText ?? "");
  const differences = proposal.differences as { path: string }[];
  check("the review shows what changes against the approved configuration", changed.includes("Angle of attack") && differences.length > 0, { changed, differences });
  observe("differences 5° to 0°", differences);

  await decide("configuration", "Approve");
  // Another program of this computer decides first. The page does not know it yet.
  is("another local program rejects it meanwhile", (await post(`/proposals/${overtaken}/reject`, { configuration_sha256: digest }, true)).status, 200);
  await activate("Approve this configuration", DECISION);
  await shows(section("Check and decision"), "The approval was not recorded.");
  await settled();
  const after = await get<Proposal>(`/proposals/${overtaken}`);
  is("a decision that came too late is refused, and the first one stays", [after.status, after.decision?.decision], ["REJECTED", "rejected"]);
  is("the first configuration is still approved", (await get<Proposal>(`/proposals/${firstId}`)).status, "APPROVED");

  const second = await draft(caseId, 0);
  await checkDraft(second);
  await decide("configuration", "Approve");
  check("the form says which approval would end", (await textOf(DECISION)).includes(firstId));
  await activate("Approve this configuration", DECISION);
  await shows(section("Check and decision"), "This does not permit a solver run.");
  await settled();
  is("another approval supersedes the first", (await get<Proposal>(`/proposals/${firstId}`)).status, "SUPERSEDED");
  const project = await selected("project");
  await browser.open(`/?${new URLSearchParams({ view: "review", project, workflow_case: caseId, proposal: firstId, execution: attemptId })}`);
  await status("Cancelled");
  await shows(section("Attempts"), "This configuration is no longer the approved one.");
  is("nothing more can be requested for it", await browser.run((of) => document.querySelector(of) === null, form("Request an attempt")), true);
}

/** Only another program can propose what the form does not offer. The page still has to show it. */
async function invalid(projectId: string, caseId: string): Promise<void> {
  const body = { case_id: caseId, parameters: { angle_of_attack: { value: 7, unit: "deg" } } };
  const { status: code, body: made } = await post("/proposals", body, true);
  const { id } = made as Proposal;
  is("another local program can still propose, without an origin", code, 201);
  await browser.open(`/?${new URLSearchParams({ view: "review", project: projectId, workflow_case: caseId, proposal: id })}`);
  await shows(section("Selected proposal"), "This is a draft.");
  const { status: now, validation } = await checkDraft(id);
  const issues = (validation?.issues ?? []) as { message: string }[];
  await shows(section("Selected proposal"), "The API found this proposal invalid.");
  const text = await textOf(section("Selected proposal"));
  check("an unsupported angle is invalid, with every reason, and nothing can be decided",
    now === "INVALID" && issues.length > 0 && issues.every(({ message }) => text.includes(message)) &&
    await browser.run((of) => document.querySelector(of) === null, DECISION), { now, issues });
  observe("invalid", issues);
}

/** Everything the page ever sent, against the table of ADR 0002. */
function audit(): void {
  const ID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
  const allowed = new RegExp(`^${base}/api/v1/(?:projects|cases|proposals|executions|proposals/${ID}/(?:validate|approve|reject)|executions/${ID}/(?:authorise|reject|queue|cancel))$`);
  const sent = writes();
  is("every change went to a route of ADR 0002, as a POST of JSON with a key",
    sent.filter((r) => r.method !== "POST" || !allowed.test(r.url) || r.headers["Content-Type"] !== "application/json" || !r.headers["Idempotency-Key"]), []);
  const byKey = new Map<string, Set<string>>();
  for (const r of sent) {
    const key = r.headers["Idempotency-Key"] ?? "";
    byKey.set(key, (byKey.get(key) ?? new Set()).add(`${r.path} ${r.body ?? ""}`));
  }
  is("one key per intent, and one intent per key: only the lost request was sent twice",
    [[...byKey.values()].every((requests) => requests.size === 1), sent.length - byKey.size], [true, 1]);
  is("the page asked nobody but its own server", browser.asked.filter((r) => !r.url.startsWith(`${base}/`)).map((r) => r.url), []);
  // The browser itself reports each failed request. These three kinds were caused on purpose or say that there is no plan yet.
  const expected = [/status of 404 .*\/executions\/[^/]+\/plan$/, /ERR_CONNECTION_RESET .*\/approve$/, /status of 409 .*\/approve$/];
  const counts = expected.map((rule) => browser.complaints.filter((c) => rule.test(c)).length);
  observe("console: no plan yet, lost answer, refused decision", counts);
  is("nothing else in the console", browser.complaints.filter((c) => !expected.some((rule) => rule.test(c))), []);
  is("one lost answer and one refusal in the console", counts.slice(1), [1, 1]);
  observe("requests", { changes: sent.map((r) => r.path), all: browser.asked.length });
}

await report("decisions", async () => {
  const before = await listed<Run>("/runs");
  const projectId = await newProject();
  const caseId = await newCase(projectId);
  const proposalId = await approveFirst(caseId);
  const cancelled = await firstAttempt(proposalId);
  const rejected = await rejectPlan(proposalId, cancelled);
  await replaceFirst(caseId, proposalId, cancelled);
  await invalid(projectId, caseId);
  const attempts = await listed<Execution>(`/executions?proposal_id=${proposalId}`);
  is("two attempts were made, and neither was claimed, launched or has a run",
    attempts.map((e) => [e.id, e.status, e.worker, e.run_id]), [[cancelled, "CANCELLED", null, null], [rejected, "REJECTED", null, null]]);
  check("no run was recorded", equal(await listed<Run>("/runs"), before));
  is("one project and one case were made", [(await listed<Project>("/projects")).filter((p) => p.name === NAME).length,
    (await listed<Case>("/cases")).filter((c) => c.project_id === projectId).length], [1, 1]);
  audit();
});
