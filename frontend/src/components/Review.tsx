// SPDX-License-Identifier: Apache-2.0
// Checking one draft, reviewing the exact configuration that came of it, and deciding about that.
import type { ReactNode } from "react";

import {
  type Answered, approveProposal, type CaseRecords, type Proposal, rejectProposal, type Sending, validateProposal,
} from "../api/client";
import { at, entriesAt, MISSING, textAt, time, vectorAt, words } from "../format";
import { type Reviewed, reviewOf } from "../review";
import type { Intent } from "../useIntent";
import type { Resource } from "../useResource";
import { CheckField, IntentForm, Outcome, SelectField, TextField, textProblem, useFields } from "./forms";
import { Warning } from "./Inspector";
import { Settings } from "./Settings";
import { Empty, Field, Fields, Loaded, LOCAL, Stated } from "./ui";

type DecisionBody = Parameters<typeof approveProposal>[1];
type Decided = "approve" | "reject";
/** One check or decision. The hash in it is the one that was in view when the person confirmed. */
export type Act = { proposalId: string } & ({ action: "validate" } | { action: Decided; decision: DecisionBody });

export function act(of: Act, sending: Sending): Promise<Answered<Proposal>> {
  if (of.action === "validate") return validateProposal(of.proposalId, sending);
  return (of.action === "approve" ? approveProposal : rejectProposal)(of.proposalId, of.decision, sending);
}

const isOpen = (intent: Intent<Act, Proposal>) => intent.state === "pending" || intent.state === "unknown";
const WHAT: Record<Act["action"], string> = { validate: "The check", approve: "The approval", reject: "The rejection" };
const RESULT: Record<Decided, string> = { approve: "approved", reject: "rejected" };

const hasDecision = ({ decision }: Proposal, action: Decided, sent: DecisionBody) =>
  decision?.decision === RESULT[action] && decision.configuration_sha256 === sent.configuration_sha256 &&
  decision.comment === (sent.comment ?? null);

/** What the records say about a request whose answer was lost. */
function inRecords(of: Act, proposal: Proposal | undefined): string {
  const again = "The records were read again. ";
  if (!proposal) return `${again}They do not have this proposal.`;
  const { status, decision } = proposal;
  if (of.action === "validate" ? status === "DRAFT" : status === "AWAITING_APPROVAL" && !decision)
    return `${again}Nothing has changed: the proposal is ${words(status).toLowerCase()}. The request could still arrive.`;
  if (of.action === "validate")
    return `${again}The proposal has been checked, and is now ${words(status).toLowerCase()}.`;
  if (hasDecision(proposal, of.action, of.decision))
    return `${again}They have exactly this decision, recorded ${time(decision?.created_at ?? null)}.`;
  return `${again}They do not have this decision. The proposal is now ${words(status).toLowerCase()}` +
    `${decision ? `, and another decision was recorded: ${decision.decision}` : ""}.`;
}

/**
 * What became of the last check or decision in this case. An open one is always shown, because
 * nothing else can be checked or decided until it is settled.
 */
export function Acted({ of, all, current, chosen, onRepeat, onDismiss, onOpen }: {
  of: Intent<Act, Proposal>;
  all: Proposal[];
  current: boolean;
  chosen: string | null;
  onRepeat: () => void;
  onDismiss: () => void;
  onOpen: (proposalId: string) => void;
}) {
  if (of.state === "idle") return null;
  const { body } = of.request;
  if (!isOpen(of) && body.proposalId !== chosen) return null;
  return (
    <section aria-label="Check and decision">
      <h3>Check and decision</h3>
      <p>
        {WHAT[body.action]} of proposal <code>{body.proposalId}</code>{" "}
        {body.proposalId !== chosen && (
          <button type="button" className="link" onClick={() => { onOpen(body.proposalId); }}>Open this proposal</button>
        )}
      </p>
      <Outcome
        of={of}
        what={WHAT[body.action]}
        done={(proposal) => <Done action={body.action} proposal={proposal} />}
        bad={of.state === "done" && of.value.status === "INVALID"}
        current={current}
        found={inRecords(body, all.find((p) => p.id === body.proposalId))}
        onRepeat={onRepeat}
        onDismiss={onDismiss}
      />
    </section>
  );
}

function Done({ action, proposal: { id, status, decision } }: { action: Act["action"]; proposal: Proposal }) {
  if (action === "validate") return status === "INVALID"
    ? <p>The API checked proposal <code>{id}</code> and found it invalid. There is nothing to decide.</p>
    : <p>The API checked proposal <code>{id}</code>. Its configuration waits for a decision.</p>;
  return (
    <>
      <p>
        The configuration of proposal <code>{id}</code> was {RESULT[action]}. Recorded
        by {decision?.reviewer ?? MISSING}, a local label. Nobody was authenticated.
      </p>
      {decision && <p>Configuration SHA-256 <code>{decision.configuration_sha256}</code></p>}
      {action === "approve" && <p>This does not permit a solver run.</p>}
    </>
  );
}

const NOT_CURRENT = "The records are being read. Nothing can be sent until they have been.";
/** Why nothing can be sent for this proposal now. An open request of its own disables the form itself. */
function blockedBy(intent: Intent<Act, Proposal>, proposal: Proposal, current: boolean): string | undefined {
  if (isOpen(intent) && !isOwn(intent, proposal))
    return "The outcome of a request about another proposal of this case is still open. It is shown above.";
  return current ? undefined : NOT_CURRENT;
}
const isOwn = (intent: Intent<Act, Proposal>, { id }: Proposal) =>
  intent.state !== "idle" && intent.request.body.proposalId === id;

type ActionProps = {
  proposal: Proposal;
  all: Proposal[];
  intent: Intent<Act, Proposal>;
  /** Whether everything that is in view was read since the last outcome. */
  current: boolean;
  onSubmit: (of: Act) => void;
};

export function CheckDraft({ proposal, all, intent, current, onSubmit }: ActionProps) {
  const waiting = all.find((p) => p.status === "AWAITING_APPROVAL");
  return (
    <IntentForm
      label="Check this draft" action="Check this draft"
      intent={isOwn(intent, proposal) ? intent.state : "idle"}
      blocked={blockedBy(intent, proposal, current)}
      onSubmit={() => { onSubmit({ proposalId: proposal.id, action: "validate" }); }}
    >
      <p>
        The API checks the request against the template. A valid one gets a fixed configuration, which then waits
        for a decision. An invalid one is closed, with the reasons. Neither can be undone, and no solver is started.
      </p>
      <p>
        A case has at most one proposal that waits. {waiting
          ? <>If this draft is valid, it replaces the proposal that waits for a decision now, <code>{waiting.id}</code>.</>
          : "None waits now."}
      </p>
    </IntentForm>
  );
}

/** Why the API found a proposal invalid, complete. */
export function Issues({ of }: { of: Proposal }) {
  return (
    <>
      <p>
        Classification: {words(textAt(of.validation, "classification") ?? MISSING)}
      </p>
      <ul className="reasons">
        {entriesAt(of.validation, "issues").map(([key, issue]) => (
          <li key={key}>
            {textAt(issue, "message") ?? JSON.stringify(issue)}{" "}
            <span className="code">
              {[textAt(issue, "field"), textAt(issue, "code")].filter(Boolean).join(", ")}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The configuration of a checked proposal. `children` is shown only below a complete review. */
export function ConfigurationReview({ of, records, children }: {
  of: Proposal;
  records: Resource<CaseRecords>;
  children?: ReactNode;
}) {
  return (
    <section aria-label="Configuration review">
      <h3>Configuration review</h3>
      <Loaded of={records} what="the revision it was compared with">
        {({ revisions }) => {
          const found = reviewOf(of, revisions);
          if ("problem" in found)
            return <p className="withheld">The configuration is not shown, and cannot be decided about here. {found.problem}</p>;
          return <><Complete of={of} reviewed={found} />{children}</>;
        }}
      </Loaded>
    </section>
  );
}

function Complete({ of, reviewed: { base, proposed, changed, same, files } }: { of: Proposal; reviewed: Reviewed }) {
  const { configuration } = proposed;
  const warnings = entriesAt(of.validation, "warnings");
  const demonstrated = entriesAt(of.validation, "demonstrated_by_runs");
  const [current, next] = [base ? `Current, revision ${base.revision_number}` : undefined, `Proposed, revision ${proposed.revision_number}`];
  const different = files.filter((f) => !f.same).length;
  return (
    <>
      <Fields>
        <Field label="Proposed">Revision {proposed.revision_number}, <code>{proposed.id}</code></Field>
        <Field label="Configuration SHA-256"><code>{proposed.configuration_sha256}</code></Field>
        <Field label="Compared with">
          {base ? <>Revision {base.revision_number}, <code>{base.id}</code></> : "Nothing. This was the first configuration of the case."}
        </Field>
        {base && <Field label="Its configuration SHA-256"><code>{base.configuration_sha256}</code></Field>}
        <Field label="Template">
          {`${textAt(configuration, "template", "key") ?? MISSING}, version ${textAt(configuration, "template", "version") ?? MISSING}`}
        </Field>
        <Field label="Classification">{words(textAt(of.validation, "classification") ?? MISSING)}</Field>
        {demonstrated.length > 0 && (
          <Field label="Converged runs of this configuration">
            {demonstrated.map(([key, run]) => <div key={key}><code>{String(run)}</code></div>)}
          </Field>
        )}
      </Fields>
      {base && (
        <p className="hint">
          Current means when the API checked the proposal: the approved configuration of the case, or the latest one if
          none was approved.
        </p>
      )}
      <h4>Engineering warnings</h4>
      {warnings.length === 0
        ? <Empty>The API gave no warnings.</Empty>
        : <ul className="warnings">{warnings.map(([key, warning]) => <Warning key={key} of={warning} />)}</ul>}
      <div className="sides">
        <div>
          <h4>Reference values and axes</h4>
          <Fields>
            <Field label="Chord"><Stated value={proposed.chord_m} unit="m" /></Field>
            <Field label="Span"><Stated value={proposed.span_m} unit="m" /></Field>
            <Field label="Reference area"><Stated value={proposed.reference_area_m2} unit="m²" /></Field>
            <Field label="Reynolds number"><Stated value={proposed.reynolds_number} /></Field>
            <Field label="Lift axis">{vectorAt(configuration, "derived", "lift_direction")}</Field>
            <Field label="Drag axis">{vectorAt(configuration, "derived", "drag_direction")}</Field>
            {entriesAt(configuration, "conventions").map(([name, value]) =>
              <Field key={name} label={words(name)}>{String(value)}</Field>)}
          </Fields>
        </div>
        <div>
          <h4>Assumptions</h4>
          <ul className="reasons">
            {entriesAt(configuration, "assumptions").map(([key, value]) => <li key={key}>{String(value)}</li>)}
          </ul>
        </div>
      </div>
      <h4>{base ? "Current and proposed values" : "Proposed values"}</h4>
      <div className="scroll" tabIndex={0} role="region" aria-label="Values, scrollable">
        {changed.length === 0
          ? <Empty>No value changes. The configuration is the same as revision {proposed.revision_number}.</Empty>
          : <Settings caption={base ? "Values that change" : "All values"} of={changed} reference={current} other={next} />}
        {same.length > 0 && <Settings caption="Values that stay the same" of={same} reference={current} other={next} />}
      </div>
      <details>
        <summary>
          {files.length} rendered input files, {base ? `${different} of them different` : "all new"}
        </summary>
        <Settings caption="SHA-256 of each input file" of={files} reference={current} other={next} />
      </details>
    </>
  );
}

const DECISIONS: Record<Decided, string> = { approve: "Approve", reject: "Reject" };
/**
 * Asks for a decision, and for a confirmation that names the decision, the proposal and the
 * digest. The confirmation is that text, so it is gone as soon as one of the three changes.
 */
export function Decide({ proposal, digest, all, intent, current, onSubmit }: ActionProps & { digest: string }) {
  const own = isOwn(intent, proposal) && intent.state !== "idle" ? intent.request.body : undefined;
  const sent = own && own.action !== "validate" ? own : undefined;
  const confirmation = (decision: string) => `${decision} ${proposal.id} ${digest}`;
  const open = isOpen(intent);
  const { values, field, ready } = useFields(
    {
      // After a refusal the decision has to be made again. Only the words are kept.
      decision: open && sent ? sent.action : "",
      confirmed: open && sent ? confirmation(sent.action) : "",
      comment: sent?.decision.comment ?? "",
    },
    ({ decision, comment, confirmed }) => ({
      decision: decision ? undefined : "Choose a decision.",
      comment: textProblem(comment, "text"),
      confirmed: decision && confirmed !== confirmation(decision) ? "Confirm what you reviewed." : undefined,
    }),
  );
  const { decision } = values;
  const chosen = decision === "approve" || decision === "reject" ? decision : undefined;
  const approved = all.find((p) => p.status === "APPROVED");
  return (
    <IntentForm
      label="Decision about the configuration"
      action={chosen ? `${DECISIONS[chosen]} this configuration` : "Record the decision"}
      intent={isOwn(intent, proposal) ? intent.state : "idle"}
      blocked={blockedBy(intent, proposal, current)}
      onSubmit={() => {
        if (ready() && chosen) onSubmit({
          proposalId: proposal.id,
          action: chosen,
          decision: { configuration_sha256: digest, ...(values.comment.trim() && { comment: values.comment }) },
        });
      }}
    >
      <h4>Decision about the configuration</h4>
      <p className="local">
        <strong>{LOCAL}.</strong> The API records the decision under its own local label. Nobody signs in, and nobody
        is verified.
      </p>
      <SelectField
        label="Decision" of={field("decision")} unset="Choose a decision"
        options={Object.entries(DECISIONS).map(([value, label]) => ({ value, label }))}
      />
      {chosen === "approve" && (
        <div className="withheld">
          <p>
            An approval covers only this configuration. It does not permit a solver run: each attempt needs its own
            plan, its own authorisation and the approval typed at the terminal.
          </p>
          <p>
            It cancels every attempt of this case that no worker holds yet. {approved
              ? <>It also ends the approval of proposal <code>{approved.id}</code>.</>
              : "No other configuration of this case is approved now."}
          </p>
        </div>
      )}
      {chosen === "reject" && <p>A rejection closes this proposal. What is approved already stays approved.</p>}
      <TextField label="Comment" of={field("comment")} optional lines={2} hint="Kept word for word with the decision." />
      {chosen && (
        <CheckField of={field("confirmed")} value={confirmation(chosen)}>
          I reviewed this configuration and want to <strong>{chosen}</strong> it.<br />
          Proposal <code>{proposal.id}</code><br />
          Configuration SHA-256 <code>{digest}</code>
        </CheckField>
      )}
      <p className="hint">A decision is final. For another one, write a new proposal.</p>
    </IntentForm>
  );
}

/** Where an execution of the selected, approved proposal is asked for. */
export function Approved({ proposal, current }: { proposal: Proposal; current: boolean }) {
  const digest = at(proposal.proposed_revision, "configuration_sha256");
  return (
    <section aria-label="Approved configuration">
      <h3>Approved configuration</h3>
      <p>
        {current ? "This is the one approved configuration of the case. " : "The records are being read again. "}
        The approval does not permit a solver run. An attempt has to be requested, planned and authorised separately, and
        approved once more at the terminal. That is not in this view yet. Until then use the API.
      </p>
      <p>Configuration SHA-256 <code>{String(digest)}</code></p>
    </section>
  );
}
