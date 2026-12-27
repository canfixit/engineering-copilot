// SPDX-License-Identifier: Apache-2.0
// Watches the attempts of scripts/test-worker.sh in a real Chromium, from outside and read-only:
// what the page says while they run, how they ended, and that no stub result can be compared.
//
// That script makes and ends the attempts, with a stub instead of the solver. This one sends no
// change, and nothing it does reaches a terminal or a launcher.
import type { Artifact, Assessment, Case, Comparison, Execution, ExecutionEvent, Project, Proposal, Run } from "../../src/api/client";
import { accessible, base, Browser, check, fits, get, is, listed, mode, observe, post, report, sleep } from "./browser.ts";
import { inspected } from "./inspect.ts";

if (mode !== "outcomes") throw new Error("Usage: outcomes.ts outcomes BASE OUT");
const LONGEST = 900_000;

/** How each scenario of scripts/test-worker.sh ends: status, code, and convergence if there is a run. */
const ENDS: Record<string, [Execution["status"], string, string | null]> = {
  converged: ["COMPLETED", "solver_exited", "converged"],
  unconverged: ["COMPLETED", "solver_exited", "not_converged"],
  failed: ["FAILED", "solver_failed", "not_assessable"],
  interrupted: ["FAILED", "interrupted", "not_assessable"],
  killed: ["FAILED", "", "not_assessable"],
  refused: ["CANCELLED", "typed_approval_not_given", null],
  tampered: ["FAILED", "revalidation_failed", null],
  slept: ["FAILED", "refused_before_launch", null],
};
const FINISHED = ["COMPLETED", "FAILED", "CANCELLED", "REJECTED"];
const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).toLowerCase().replaceAll("_", " ");

type Attempt = { scenario: string; caseId: string; address: string; execution: Execution };
/** The case of a proposal never changes, so it is asked for once. The API has other work to do here. */
const caseOf = new Map<string, string>();
/** The first attempt of each scenario. A later one is the retry that follows a refusal. */
async function attempts(): Promise<Map<string, Attempt>> {
  const [projects, cases, executions] = await Promise.all([listed<Project>("/projects"), listed<Case>("/cases"), listed<Execution>("/executions")]);
  const found = new Map<string, Attempt>();
  for (const execution of executions.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const case_id = caseOf.get(execution.proposal_id) ?? (await get<Proposal>(`/proposals/${execution.proposal_id}`)).case_id;
    caseOf.set(execution.proposal_id, case_id);
    const { project_id } = cases.find((c) => c.id === case_id) ?? {};
    const scenario = projects.find((p) => p.id === project_id)?.name;
    if (!project_id || !scenario || found.has(scenario)) continue;
    const steps = { view: "review", project: project_id, workflow_case: case_id, proposal: execution.proposal_id, execution: execution.id };
    found.set(scenario, { scenario, caseId: case_id, address: `/?${new URLSearchParams(steps)}`, execution });
  }
  return found;
}

type Said = { status: string; origin: string | null; next: string; reason: string | null; buttons: string[] };
const said = (browser: Browser) => browser.run((): Said => {
  const section = document.querySelector<HTMLElement>("section[aria-label='Selected attempt']");
  return {
    status: section?.querySelector(".heading .badge")?.lastChild?.textContent?.trim() ?? "",
    origin: section?.querySelector(".heading .origin")?.textContent ?? null,
    next: section?.innerText ?? "",
    reason: section?.querySelector(".withheld .code")?.textContent ?? null,
    buttons: [...document.querySelectorAll<HTMLElement>("main button")].map((b) => b.innerText),
  };
});
const opened = async (browser: Browser, { address, execution }: Attempt) => {
  await browser.open(address);
  await browser.until("the attempt", (id) => document.querySelector("section[aria-label='Selected attempt'] .heading code")?.textContent === id, execution.id);
};

/** One attempt, watched without touching the page until it has ended. */
async function follow(browser: Browser, attempt: Attempt): Promise<void> {
  await opened(browser, attempt);
  const seen: string[] = [];
  for (const start = Date.now(); Date.now() - start < LONGEST; await sleep(500)) {
    const { status } = await said(browser);
    if (status && seen.at(-1) !== status) seen.push(status);
    if (FINISHED.map(words).includes(status)) break;
  }
  const events = (await listed<ExecutionEvent>(`/executions/${attempt.execution.id}/events`)).map((e) => words(e.to_status));
  observe("followed without a reload", { seen, events });
  check(`${attempt.scenario}: the page follows the attempt to its end by itself, through ${seen.length} states and in order`,
    seen.length > 1 && seen.at(-1) === "Completed" && seen.every((s, i) => events.indexOf(s) > (i === 0 ? -1 : events.indexOf(seen[i - 1] ?? ""))), { seen, events });
  await browser.until("the recorded run", () => document.querySelector("section[aria-label='Recorded run'] .synthetic-notice") !== null);
  check(`${attempt.scenario}: the recorded run appears without a reload, marked as synthetic`, true);
}

async function running(browser: Browser, attempt: Attempt): Promise<boolean> {
  await opened(browser, attempt);
  const { status, next } = await said(browser);
  if (status !== "Running") return false;
  check("RUNNING: the page says that it cannot stop the solver, and where the approval was typed",
    next.includes("It cannot be stopped from here") && next.includes("The approval was typed and the solver runs."), next);
  is("RUNNING: nothing here can cancel, launch or stop it",
    await browser.run(() => document.querySelectorAll("section[aria-label='Selected attempt'] :is(form, button, summary)").length), 0);
  await browser.run(() => document.querySelector("section[aria-label='Selected attempt']")?.scrollIntoView());
  await browser.screenshot("outcome-running");
  return true;
}

async function ended(browser: Browser, attempt: Attempt): Promise<void> {
  const { scenario, caseId } = attempt;
  const [status, code, convergence] = ENDS[scenario] ?? ["COMPLETED", "", null];
  const execution = await get<Execution>(`/executions/${attempt.execution.id}`);
  const events = await listed<ExecutionEvent>(`/executions/${execution.id}/events`);
  await opened(browser, attempt);
  await browser.until("every event", (count) => document.querySelectorAll("section[aria-label='Attempt events'] tbody > tr").length === count, events.length);
  const shown = await said(browser);
  const recorded = (execution.status_detail as { code?: string } | null)?.code ?? "";
  is(`${scenario}: the page shows the outcome, its recorded reason and its origin`,
    [shown.status, shown.reason, shown.origin, code === "" || recorded === code], [words(status), recorded, "Synthetic", true]);
  is(`${scenario}: every event, in order`, await browser.run(() =>
    [...document.querySelectorAll("section[aria-label='Attempt events'] tbody > tr th")].map((e) => e.textContent)), events.map((e) => words(e.to_status)));
  check(`${scenario}: it has ended, and nothing offers to launch or stop it`, !shown.buttons.some((b) => /launch|run this|start|stop/i.test(b)) &&
    await browser.run(() => document.querySelector("section[aria-label='Selected attempt'] form, section[aria-label='Selected attempt'] pre.command") === null), shown.buttons);
  observe(scenario, { execution: execution.id, status: execution.status, detail: execution.status_detail, run: execution.run_id, events: events.map((e) => [e.to_status, e.actor]) });
  if (convergence === null) {
    is(`${scenario}: no run was recorded, and the page says so`, [execution.run_id, shown.next.includes("No run was recorded for it.") ||
      await browser.run(() => document.querySelector("section[aria-label='Recorded run']") === null)], [null, true]);
    return;
  }
  await browser.until("the assessment", () => [...document.querySelectorAll("section[aria-label='Recorded run'] .state .badge")]
    .filter((e) => !e.textContent.includes("Loading")).length === 3);
  const run = await get<Run>(`/runs/${execution.run_id ?? ""}`);
  const assessment = await get<Assessment>(`/runs/${run.id}/assessment`);
  is(`${scenario}: execution, convergence and validation are stated apart`, await browser.run(() =>
    [...document.querySelectorAll("section[aria-label='Recorded run'] .state .badge")].map((e) => e.lastChild?.textContent?.trim())),
  [words(run.status), words(convergence), "Not validated"]);
  is(`${scenario}: the run is synthetic and belongs to this attempt`, [run.origin, run.execution_id, assessment.numerical_convergence],
    ["synthetic", execution.id, convergence]);
  if (scenario === "converged" || scenario === "failed") {
    await accessible(browser, `the ${scenario} attempt`);
    await fits(browser, `the ${scenario} attempt`, { name: `outcome-${scenario}-narrow`, of: "section[aria-label='Selected attempt']" });
    await browser.run(() => { document.querySelector("section[aria-label='Selected attempt']")?.scrollIntoView(); });
    await browser.screenshot(`outcome-${scenario}`);
  }
  const artifacts = await listed<Artifact>(`/runs/${run.id}/artifacts`);
  await browser.click("Inspect the recorded run", "section[aria-label='Recorded run']");
  await browser.until("the run in Inspect", () => document.querySelector("main .synthetic-notice") !== null);
  const has = scenario === "converged" || scenario === "unconverged";
  await inspected(browser, { run, caseId, angle: ["converged", "killed", "interrupted"].includes(scenario) ? 5 : 0, files: has });
  if (has) {
    check(`${scenario}: its chart is stamped as synthetic`, await browser.run(() => document.querySelector("main figure.synthetic .stamp") !== null));
    await browser.screenshot(`outcome-${scenario}-inspect`);
  }
  observe(`${scenario} files`, artifacts.length);
}

async function neverCompared(browser: Browser, reference: Attempt, other: Attempt): Promise<void> {
  const ids = await Promise.all([reference, other].map(async ({ execution }) => (await get<Execution>(`/executions/${execution.id}`)).run_id ?? ""));
  const { status, body } = await post("/comparisons", { reference_run_id: ids[0], other_run_id: ids[1] }, false);
  const answer = body as Comparison;
  await browser.open(`/?${new URLSearchParams({ view: "compare", reference_case: reference.caseId, reference: ids[0] ?? "", other_case: other.caseId, other: ids[1] ?? "" })}`);
  await browser.until("the answer", () => document.querySelector("#outcome + [role=status]")?.textContent.startsWith("Comparison withheld") === true);
  const page = await browser.run(() => ({
    reasons: [...document.querySelectorAll("ul[aria-label='Reasons for withholding'] li")].map((e) => e.textContent),
    drawn: document.querySelectorAll("main canvas, main img").length,
    synthetic: document.querySelector(".synthetic-notice") !== null,
  }));
  const label = `${reference.scenario} and ${other.scenario}`;
  is(`${label}: withheld with every reason, no value and no chart`, [status, answer.status, answer.differences, page.reasons, page.drawn, page.synthetic],
    [200, "withheld", null, answer.reasons, 0, true]);
  check(`${label}: one reason is that the result is not CFD`, answer.reasons.some((r) => r.includes("not CFD")), answer.reasons);
  observe(label, answer.reasons);
}

await report("outcomes", async () => {
  const [watcher, checker] = [await Browser.open({ writes: false }), await Browser.open({ writes: false })];
  let following: Promise<void> | undefined;
  let sawRunning = false;
  const done = new Set<string>();
  for (const start = Date.now(); done.size < Object.keys(ENDS).length; await sleep(1000)) {
    if (Date.now() - start > LONGEST) throw new Error(`Only these ended: ${[...done].join(", ")}`);
    const all = await attempts();
    const converged = all.get("converged");
    // A failure is reported when it is awaited below.
    if (converged && !following) { following = follow(watcher, converged); following.catch(() => undefined); }
    if (!sawRunning) for (const scenario of ["killed", "interrupted"]) {
      const slow = all.get(scenario);
      if (!sawRunning && slow?.execution.status === "RUNNING") sawRunning = await running(checker, slow);
    }
    // One at a time, so that RUNNING is not missed while an ended one is looked at.
    const next = [...all.values()].find(({ scenario, execution }) => scenario in ENDS && !done.has(scenario) && FINISHED.includes(execution.status));
    if (next) { await ended(checker, next); done.add(next.scenario); }
  }
  await following;
  check("RUNNING was seen in the page while a stub ran", sawRunning);
  const all = await attempts();
  const [converged, unconverged, failed] = ["converged", "unconverged", "failed"].map((name) => all.get(name));
  if (!converged || !unconverged || !failed) throw new Error("An attempt has gone");
  await neverCompared(checker, unconverged, converged);
  await neverCompared(checker, failed, converged);
  is("no error, warning or policy violation in the console, except that a plan was not ready", [...watcher.complaints, ...checker.complaints]
    .filter((c) => !/status of 404 .*\/executions\/[^/]+\/plan$/.test(c)), []);
  const asked = [...watcher.asked, ...checker.asked];
  is("the pages only read and asked for comparisons", asked.filter((r) => r.method !== "GET" && r.pair === null), []);
  is("the pages asked nobody but their own server", asked.filter((r) => !r.url.startsWith(`${base}/`) && !r.url.startsWith("blob:")).map((r) => r.url), []);
});
