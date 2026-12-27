// SPDX-License-Identifier: Apache-2.0
// Attempts to run one approved configuration: asking for one, deciding about its plan, queueing or
// cancelling it, and following what a person does at the terminal. Nothing here can start a solver.
import { type ReactNode, useContext, useEffect, useEffectEvent, useState } from "react";

import {
  type Answered, ApiError, authoriseExecution, cancelExecution, type CaseRecords, type Execution, loadAssessment, loadExecution,
  loadExecutionEvents, loadExecutions, loadPlan, type Proposal, queueExecution, rejectExecution, requestExecution, type Sending,
} from "../api/client";
import { MISSING, textAt, time, words } from "../format";
import { select } from "../selection";
import { commandFor, type Step } from "../terminal";
import type { Intent } from "../useIntent";
import { RefreshContext, type Resource, useCurrent, useResource } from "../useResource";
import { Tree } from "./Details";
import { DecisionForm } from "./Decision";
import { CheckField, IntentForm, isOpen, NOT_CURRENT, Outcome, TextField, textProblem, useFields } from "./forms";
import { PlanReview } from "./PlanReview";
import { Origin, States } from "./RunOverview";
import { Badge, Empty, Field, Fields, Loaded, LOCAL, OriginBadge, Table, type Tone } from "./ui";

type PlanDecision = Parameters<typeof authoriseExecution>[1];
/** One request about one attempt. The hash in it is the one of the plan that was in view. */
export type AttemptAct = { proposalId: string } & (
  | { action: "request" }
  | { action: "authorise" | "reject"; executionId: string; decision: PlanDecision }
  | { action: "queue"; executionId: string }
  | { action: "cancel"; executionId: string; cancel: Parameters<typeof cancelExecution>[1] }
);
export type AttemptIntent = Intent<AttemptAct, Execution>;

export function actOnAttempt(of: AttemptAct, sending: Sending): Promise<Answered<Execution>> {
  switch (of.action) {
    case "request": return requestExecution({ proposal_id: of.proposalId }, sending);
    case "authorise": return authoriseExecution(of.executionId, of.decision, sending);
    case "reject": return rejectExecution(of.executionId, of.decision, sending);
    case "queue": return queueExecution(of.executionId, sending);
    case "cancel": return cancelExecution(of.executionId, of.cancel, sending);
  }
}

type Status = Execution["status"];
const FINISHED: readonly Status[] = ["COMPLETED", "FAILED", "CANCELLED", "REJECTED"];
const isFinished = ({ status }: Execution) => FINISHED.includes(status);
/** The states from which the API still cancels. Later a worker holds the attempt. */
const CANCELLABLE: readonly Status[] = ["PREPARING", "AWAITING_EXECUTION_APPROVAL", "AUTHORISED", "QUEUED"];

// Completed is not green: it says nothing about convergence.
const TONE: Partial<Record<Status, Tone>> = {
  AWAITING_EXECUTION_APPROVAL: "warn", AUTHORISED: "info", QUEUED: "info", CLAIMED: "info", LAUNCHING: "info",
  RUNNING: "info", COMPLETED: "info", FAILED: "bad",
};
function AttemptStatus({ of }: { of: Status }) {
  return <Badge tone={TONE[of] ?? "neutral"}>{words(of)}</Badge>;
}

// --- What became of a request ---

const WHAT: Record<AttemptAct["action"], string> = {
  request: "The request for an attempt",
  authorise: "The authorisation",
  reject: "The rejection of the plan",
  queue: "The move to the queue",
  cancel: "The cancellation",
};

/** What the records say about a request whose answer was lost. */
function inRecords(of: Exclude<AttemptAct, { action: "request" }>, all: Execution[]): string {
  const again = "The records were read again. ";
  const found = all.find((e) => e.id === of.executionId);
  if (!found) return `${again}They do not have this attempt.`;
  const now = `The attempt is now ${words(found.status).toLowerCase()}`;
  const nothing = `${again}Nothing has changed. ${now}. The request could still arrive.`;
  switch (of.action) {
    case "authorise":
    case "reject": {
      const { authorisation: by } = found;
      if (!by) return found.status === "AWAITING_EXECUTION_APPROVAL" ? nothing : `${again}They do not have this decision. ${now}.`;
      const same = by.decision === (of.action === "authorise" ? "approved" : "rejected") &&
        by.plan_sha256 === of.decision.plan_sha256 && by.comment === (of.decision.comment ?? null);
      return same ? `${again}They have exactly this decision, recorded ${time(by.created_at)}. ${now}.`
        : `${again}They do not have this decision. Another one was recorded: ${by.decision}. ${now}.`;
    }
    case "queue":
      return found.status === "AUTHORISED" ? nothing : `${again}${now}.`;
    case "cancel":
      return CANCELLABLE.includes(found.status) ? nothing : `${again}${now}.`;
  }
}

/**
 * What became of the last request about an attempt in this case. An open one is always shown,
 * because nothing else can be decided until it is settled.
 */
export function AttemptActed({ of, chosen, onRepeat, onDismiss, onOpen }: {
  of: AttemptIntent;
  chosen: { proposalId: string | null; executionId: string | null };
  onRepeat: () => void;
  onDismiss: () => void;
  onOpen: (proposalId: string, executionId: string | null) => void;
}) {
  const body = of.state === "idle" ? null : of.request.body;
  const { resource, current } = useCurrent(loadExecutions, body?.proposalId ?? null);
  if (of.state === "idle" || !body) return null;
  const about = body.action !== "request" ? body.executionId : of.state === "done" ? of.value.id : null;
  const here = body.proposalId === chosen.proposalId && (about === null || about === chosen.executionId);
  if (!isOpen(of) && !here) return null;
  const all = resource.state === "ready" ? resource.value : [];
  const matches = body.action === "request" && of.state === "unknown" ? all.filter((e) => !of.request.known.includes(e.id)) : [];
  return (
    <section aria-label="Request about an attempt">
      <h3>Request about an attempt</h3>
      <p>
        {WHAT[body.action]}{about && <> <code>{about}</code></>}, for proposal <code>{body.proposalId}</code>{" "}
        {!here && (
          <button type="button" className="link" onClick={() => { onOpen(body.proposalId, about); }}>Open it</button>
        )}
      </p>
      <Outcome
        of={of}
        what={WHAT[body.action]}
        done={(execution) => <Done action={body.action} execution={execution} />}
        current={current}
        matches={matches.map((e) => ({ id: e.id, label: "the new attempt", open: () => { onOpen(e.proposal_id, e.id); } }))}
        {...(body.action !== "request" && { found: inRecords(body, all) })}
        onRepeat={onRepeat}
        onDismiss={onDismiss}
      />
    </section>
  );
}

function Done({ action, execution: { id, authorisation } }: { action: AttemptAct["action"]; execution: Execution }) {
  switch (action) {
    case "request":
      return <p>Attempt <code>{id}</code> was requested. This prepared and started nothing.</p>;
    case "authorise":
    case "reject":
      return (
        <>
          <p>
            The plan of attempt <code>{id}</code> was {action === "authorise" ? "authorised" : "rejected"}. Recorded
            by {authorisation?.reviewer ?? MISSING}, a local label. Nobody was authenticated.
          </p>
          {authorisation && <p>Plan SHA-256 <code>{authorisation.plan_sha256}</code></p>}
          {action === "authorise" && <p>This started nothing, and does not replace the approval typed at the terminal.</p>}
        </>
      );
    case "queue":
      return <p>Attempt <code>{id}</code> was queued. This started nothing.</p>;
    case "cancel":
      return <p>Attempt <code>{id}</code> was cancelled.</p>;
  }
}

// --- The attempts of one configuration ---

type Shared = {
  proposal: Proposal;
  intent: AttemptIntent;
  /** Why nothing can be sent now because of something else in this case. */
  busy: string | undefined;
  /** Whether everything that is in view was read since the last outcome. */
  current: boolean;
  onSubmit: (of: AttemptAct, known?: readonly string[]) => void;
};

/** Why this form cannot send. An open request of its own disables the form itself. */
function blockedBy({ intent, busy, current }: Shared, own: boolean): string | undefined {
  if (busy !== undefined) return busy;
  if (isOpen(intent) && !own) return "The outcome of another request about an attempt of this case is still open. It is shown above.";
  return current ? undefined : NOT_CURRENT;
}
const isOwn = (intent: AttemptIntent, actions: AttemptAct["action"][], id: string) =>
  intent.state !== "idle" && actions.includes(intent.request.body.action) &&
  id === (intent.request.body.action === "request" ? intent.request.body.proposalId : intent.request.body.executionId);

/** Another request, or another state of it, starts with nothing confirmed. */
const keyOf = (intent: AttemptIntent, actions: AttemptAct["action"][], id: string) =>
  intent.state !== "idle" && isOwn(intent, actions, id) ? `${intent.state} ${intent.request.key}` : "";

export function Attempts({ records, chosen, onChoose, ...shared }: Shared & {
  records: Resource<CaseRecords>;
  chosen: string | null;
  onChoose: (executionId: string) => void;
}) {
  const { proposal } = shared;
  const { resource, current } = useCurrent(loadExecutions, proposal.id);
  const isApproved = proposal.status === "APPROVED";
  return (
    <>
      <section aria-label="Attempts">
        <h3>Attempts</h3>
        {!isApproved && (
          <p className="withheld">
            This configuration is no longer the approved one. No attempt can be requested, authorised or queued for it.
            Those made before stay on record.
          </p>
        )}
        <Loaded of={resource} what="the attempts">
          {(all) => (
            <>
              <History of={all} chosen={chosen} onChoose={onChoose} />
              {isApproved && <Requesting all={all} {...shared} current={shared.current && current} />}
              {chosen && !all.some((e) => e.id === chosen) && (current
                ? <Empty>This configuration has no attempt with the ID {chosen}.</Empty>
                : <p className="loading" role="status">Reading the records again…</p>)}
            </>
          )}
        </Loaded>
      </section>
      {resource.state === "ready" && resource.value.filter((e) => e.id === chosen).map((execution) => (
        <Selected key={execution.id} of={execution} records={records} {...shared} current={shared.current && current} />
      ))}
    </>
  );
}

function History({ of, chosen, onChoose }: { of: Execution[]; chosen: string | null; onChoose: (executionId: string) => void }) {
  if (of.length === 0) return <Empty>No attempt has been requested for this configuration.</Empty>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Attempts, scrollable">
      <Table
        caption={`All attempts with this configuration, oldest first. ${LOCAL}.`}
        head={["Requested", "Status", "Decision about the plan", "Origin of a result", "Recorded run"]}
      >
        {of.map((e) => (
          <tr key={e.id} className={e.id === chosen ? "current" : undefined}>
            <th scope="row">
              <button
                type="button" className="link" aria-current={e.id === chosen ? "true" : undefined}
                onClick={() => { onChoose(e.id); }}
              >
                {time(e.created_at)}
              </button>
            </th>
            <td><AttemptStatus of={e.status} /></td>
            <td>
              {e.authorisation
                ? `${words(e.authorisation.decision)} by ${e.authorisation.reviewer}, ${time(e.authorisation.created_at)}`
                : <span className="missing">None</span>}
            </td>
            <td>{e.result_origin ? <OriginBadge origin={e.result_origin} /> : <span className="missing">Not known yet</span>}</td>
            <td>{e.run_id ? <code>{e.run_id}</code> : <span className="missing">None</span>}</td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function Requesting({ all, ...shared }: Shared & { all: Execution[] }) {
  const { proposal, intent, onSubmit } = shared;
  const unfinished = all.find((e) => !isFinished(e));
  if (unfinished)
    return (
      <p className="hint">
        An approved configuration has at most one unfinished attempt. For another one, <code>{unfinished.id}</code> has to
        end first.
      </p>
    );
  const own = isOwn(intent, ["request"], proposal.id);
  return (
    <IntentForm
      label="Request an attempt" action="Request an attempt" intent={own ? intent.state : "idle"}
      blocked={blockedBy(shared, own)}
      onSubmit={() => { onSubmit({ proposalId: proposal.id, action: "request" }, all.map((e) => e.id)); }}
    >
      <p>
        This asks for one attempt with exactly this configuration. It starts nothing: a person first has to prepare the
        mesh and the plan at a terminal.
      </p>
      {all.length > 0 && (
        <p>
          A retry is a new attempt, with a plan, an authorisation and a typed approval of its own. Nothing is carried over
          from the attempts above.
        </p>
      )}
      <p>Configuration SHA-256 <code>{proposal.proposed_revision?.configuration_sha256}</code></p>
    </IntentForm>
  );
}

// --- One attempt ---

function Command({ step, of }: { step: Step; of: Execution }) {
  const command = commandFor(step, of.id);
  return command && <pre className="command">{command}</pre>;
}

const TERMINAL = "at a terminal, in the root directory of the repository that this API was started from:";
const RECOVER = "If that worker was stopped or the computer restarted, wait two minutes. Then record how the attempt ended:";

/** What the attempt waits for. The workbench only ever shows commands, and it knows no progress. */
function Next({ of }: { of: Execution }) {
  const recover = <><p>{RECOVER}</p><Command step="recover" of={of} /></>;
  switch (of.status) {
    case "PREPARING":
      return of.worker === null ? (
        <>
          <p>It has no mesh and no plan yet. No flow solver is involved in making them. Someone has to do that {TERMINAL}</p>
          <Command step="prepare" of={of} />
        </>
      ) : <><p>A worker is making the mesh and the plan. No flow solver is involved.</p>{recover}</>;
    case "AWAITING_EXECUTION_APPROVAL":
      return <p>Its plan is below and waits for a decision. Nothing has started.</p>;
    case "AUTHORISED":
      return <p>Its plan is authorised, for this attempt only. Nothing has started. Below, it can be queued for a worker.</p>;
    case "QUEUED":
      return (
        <>
          <p>It waits for a person to launch it {TERMINAL}</p>
          <Command step="run" of={of} />
          <p>
            The launcher checks everything again, shows the case and asks for an approval phrase. Only that approval, typed
            there by a person, starts the solver. The workbench cannot give, prepare or replace it.
          </p>
        </>
      );
    case "CLAIMED":
      return <><p>A worker has claimed it, and checks everything again before the launcher starts.</p>{recover}</>;
    case "LAUNCHING":
      return (
        <>
          <p>The launcher asks for the typed approval at the worker&apos;s terminal. No solver has been recorded as started.</p>
          {recover}
        </>
      );
    case "RUNNING":
      return (
        <>
          <p>
            The approval was typed and the solver runs. It cannot be stopped from here, and only the terminal shows how far
            it is. To stop it, press Ctrl-C at that terminal, which is recorded as an interruption.
          </p>
          {recover}
        </>
      );
    case "COMPLETED":
      return <p>The solver ended and its evidence matches the plan. That says nothing about convergence or accuracy.</p>;
    case "REJECTED":
    case "CANCELLED":
    case "FAILED":
      return <p>This attempt has ended, and is never launched again.{of.run_id === null && " No run was recorded for it."}</p>;
  }
}

const LOOK = 10_000;
type Look = { found: Execution } | { error: string };

/**
 * Reads the attempt again from time to time, because it changes at the terminal. Only if it did
 * change, everything is read again. Otherwise what a person is filling in stays as it is.
 */
function useLooks(of: Execution): Look {
  const { refresh } = useContext(RefreshContext);
  const [last, setLast] = useState<Look>();
  const arrived = useEffectEvent((found: Execution) => {
    setLast({ found });
    if (found.status !== of.status || found.run_id !== of.run_id || found.worker !== of.worker || found.plan_sha256 !== of.plan_sha256)
      refresh();
  });
  const { id } = of;
  const finished = isFinished(of);
  useEffect(() => {
    if (finished) return;
    const controller = new AbortController();
    let looking = false;
    const timer = setInterval(() => {
      if (looking) return;
      looking = true;
      loadExecution(id, controller.signal).then(
        (found) => { if (!controller.signal.aborted) arrived(found); },
        (error: unknown) => {
          if (!controller.signal.aborted) setLast({ error: error instanceof ApiError ? error.message : String(error) });
        },
      ).finally(() => { looking = false; });
    }, LOOK);
    return () => { clearInterval(timer); controller.abort(); };
  }, [id, finished]);
  return last ?? { found: of };
}

function Following({ of }: { of: Execution }) {
  const last = useLooks(of);
  // A look can be older than what was read since. Only the sign of the same worker counts.
  const beat = "found" in last && last.found.worker === of.worker ? last.found.heartbeat_at ?? of.heartbeat_at : of.heartbeat_at;
  return (
    <>
      {of.worker !== null && (
        <Fields>
          <Field label="Worker">{of.worker}</Field>
          <Field label="Claimed">{of.claimed_at && time(of.claimed_at)}</Field>
          <Field label="Last sign of the worker">{beat && time(beat)}</Field>
        </Fields>
      )}
      {!isFinished(of) && ("error" in last
        ? <p className="withheld" role="status">The last look at this attempt failed. {last.error} What is shown may be out of date.</p>
        : <p className="hint">The workbench looks for a change every {LOOK / 1000} seconds. It does not know how long a step takes.</p>)}
    </>
  );
}

/** Why it has this status, as recorded. */
function Reason({ of: { status_detail: detail } }: { of: Execution }) {
  const code = textAt(detail, "code");
  if (code === null) return null;
  return (
    <div className="withheld">
      <strong>Recorded reason</strong>
      <p>{textAt(detail, "message") ?? <span className="missing">No comment</span>}</p>
      <p className="code">{code}</p>
    </div>
  );
}

function Selected({ of, records, ...shared }: Shared & { of: Execution; records: Resource<CaseRecords> }) {
  const { proposal, intent } = shared;
  const { resource: plan, current: planCurrent } = useCurrent(loadPlan, of.id);
  const { authorisation } = of;
  return (
    <>
      <section aria-label="Selected attempt">
        <h3>Selected attempt</h3>
        <p className="heading">
          <AttemptStatus of={of.status} /> {of.result_origin && <OriginBadge origin={of.result_origin} />} <code>{of.id}</code>
        </p>
        <Next of={of} />
        <Reason of={of} />
        <Following of={of} />
        <div className="sides">
          <Fields>
            <Field label="Requested">{time(of.created_at)}</Field>
            <Field label="Requested by">{of.requested_by} (unauthenticated)</Field>
            <Field label="Last changed">{time(of.updated_at)}</Field>
            <Field label="Configuration SHA-256"><code>{of.configuration_sha256}</code></Field>
            <Field label="Plan SHA-256">{of.plan_sha256 ? <code>{of.plan_sha256}</code> : <span className="missing">No plan</span>}</Field>
          </Fields>
          <Fields>
            <Field label="Decision about the plan">
              {authorisation ? words(authorisation.decision) : <span className="missing">None</span>}
            </Field>
            {authorisation && (
              <>
                <Field label="Recorded by">{authorisation.reviewer} ({words(authorisation.identity_kind)}, unauthenticated)</Field>
                <Field label="Recorded at">{time(authorisation.created_at)}</Field>
                <Field label="Comment">{authorisation.comment}</Field>
                <Field label="For the plan SHA-256"><code>{authorisation.plan_sha256}</code></Field>
              </>
            )}
          </Fields>
        </div>
        {CANCELLABLE.includes(of.status) && (
          <Cancel key={keyOf(intent, ["cancel"], of.id)} of={of} {...shared} />
        )}
      </section>
      {of.run_id !== null && <RecordedRun of={of} records={records} caseId={proposal.case_id} />}
      <PlanReview of={of} proposal={proposal} plan={plan}>
        {(digest) => proposal.status === "APPROVED" && (
          <>
            {of.status === "AWAITING_EXECUTION_APPROVAL" &&
              <DecidePlan key={keyOf(intent, ["authorise", "reject"], of.id)} of={of} digest={digest} {...shared} current={shared.current && planCurrent} />}
            {of.status === "AUTHORISED" && <Queue of={of} digest={digest} {...shared} current={shared.current && planCurrent} />}
          </>
        )}
      </PlanReview>
      <Events of={of} />
    </>
  );
}

/** Asks for a decision about exactly the plan that is in view. */
function DecidePlan({ of, digest, ...shared }: Shared & { of: Execution; digest: string }) {
  const { proposal, intent, onSubmit } = shared;
  const own = isOwn(intent, ["authorise", "reject"], of.id);
  const body = own && intent.state !== "idle" ? intent.request.body : undefined;
  return (
    <DecisionForm<"authorise" | "reject">
      about="plan"
      record={{ label: "Execution", id: of.id }}
      digest={digest}
      choices={{
        authorise: {
          label: "Authorise",
          effect: (
            <p className="withheld">
              An authorisation covers this one attempt with exactly this plan. It starts nothing and queues nothing, and it
              does not replace the approval that a person types at the terminal. It does not expire. The worker refuses to
              launch if anything that the plan binds has changed.
            </p>
          ),
        },
        reject: { label: "Reject", effect: <p>A rejection ends this attempt. The configuration stays approved.</p> },
      }}
      sent={body?.action === "authorise" || body?.action === "reject"
        ? { decision: body.action, comment: body.decision.comment } : undefined}
      intent={own ? intent.state : "idle"}
      blocked={blockedBy(shared, own)}
      last="A decision is final. For another plan, request a new attempt."
      onSubmit={(action, comment) => {
        onSubmit({ proposalId: proposal.id, action, executionId: of.id, decision: { plan_sha256: digest, ...comment } });
      }}
    />
  );
}

function Queue({ of, digest, ...shared }: Shared & { of: Execution; digest: string }) {
  const { proposal, intent, onSubmit } = shared;
  const own = isOwn(intent, ["queue"], of.id);
  return (
    <IntentForm
      label="Queue this attempt" action="Queue this attempt" intent={own ? intent.state : "idle"}
      blocked={blockedBy(shared, own)}
      onSubmit={() => { onSubmit({ proposalId: proposal.id, action: "queue", executionId: of.id }); }}
    >
      <h4>Queue</h4>
      <p>
        This offers the authorised attempt to a worker. It starts nothing: a person has to run the worker at a terminal and
        type the approval there.
      </p>
      <p>Plan SHA-256 <code>{digest}</code></p>
    </IntentForm>
  );
}

function Cancel({ of, ...shared }: Shared & { of: Execution }) {
  const { proposal, intent, onSubmit } = shared;
  const own = isOwn(intent, ["cancel"], of.id);
  const sent = own && intent.state !== "idle" && intent.request.body.action === "cancel" ? intent.request.body.cancel : undefined;
  const { values, field, ready } = useFields(
    { comment: sent?.comment ?? "", confirmed: own && isOpen(intent) ? of.id : "" },
    ({ comment, confirmed }) => ({
      comment: textProblem(comment, "text"),
      confirmed: confirmed === of.id ? undefined : "Confirm which attempt to cancel.",
    }),
  );
  return (
    <details open={own && intent.state !== "done" ? true : undefined}>
      <summary>Cancel this attempt</summary>
      <IntentForm
        label="Cancel this attempt" action="Cancel this attempt" intent={own ? intent.state : "idle"}
        blocked={blockedBy(shared, own)}
        onSubmit={() => {
          if (ready()) onSubmit({
            proposalId: proposal.id, action: "cancel", executionId: of.id,
            cancel: values.comment.trim() ? { comment: values.comment } : {},
          });
        }}
      >
        <p>
          This is possible until a worker claims the attempt for launch. It cannot be undone. The configuration stays
          approved, and another attempt can be requested.
        </p>
        <TextField label="Comment" of={field("comment")} optional lines={2} hint="Kept word for word as the reason." />
        <CheckField of={field("confirmed")} value={of.id}>I want to <strong>cancel</strong> attempt <code>{of.id}</code>.</CheckField>
      </IntentForm>
    </details>
  );
}

// --- What came of it ---

const ACTOR: Record<string, string> = { ec_app: "API", ec_worker: "Worker" };

function Events({ of }: { of: Execution }) {
  const events = useResource(loadExecutionEvents, of.id);
  return (
    <section aria-label="Attempt events">
      <h3>Attempt events</h3>
      <Loaded of={events} what="the events">
        {(value) => value.length === 0 ? <Empty>No events are recorded for this attempt.</Empty> : (
          <div className="scroll" tabIndex={0} role="region" aria-label="Events, scrollable">
            <Table caption="Every recorded change of state, oldest first" head={["No.", "Time", "State", "Made by", "Detail"]}>
              {value.map((event) => (
                <tr key={event.sequence}>
                  <td>{event.sequence}</td>
                  <td className="number">{time(event.occurred_at)}</td>
                  <th scope="row">{words(event.to_status)}</th>
                  <td>{[ACTOR[event.actor] ?? event.actor, event.worker].filter(Boolean).join(", ")}</td>
                  <td><Tree value={event.detail} /></td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Loaded>
    </section>
  );
}

function RecordedRun({ of, records, caseId }: { of: Execution; records: Resource<CaseRecords>; caseId: string }) {
  const run = records.state === "ready" ? records.value.runs.find((r) => r.id === of.run_id && r.execution_id === of.id) : undefined;
  const assessment = useResource(loadAssessment, run?.id ?? null);
  let content: ReactNode = (
    <Loaded of={records} what="the recorded run">
      {() => <Empty>The records of this case do not have the run {of.run_id} of this attempt. Refresh to read them again.</Empty>}
    </Loaded>
  );
  if (run) content = (
    <>
      <Origin run={run} />
      <States run={run} assessment={assessment} />
      <button type="button" className="secondary" onClick={() => { select(caseId, run.id); }}>Inspect the recorded run</button>
    </>
  );
  return <section aria-label="Recorded run"><h3>Recorded run</h3>{content}</section>;
}
