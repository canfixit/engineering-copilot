// SPDX-License-Identifier: Apache-2.0
// The proposals of one case: a new draft, all that were made before, and one of them in full.
import { type ReactNode, useState } from "react";

import { type Case, type CaseRecords, createProposal, type Execution, loadProposals, type Proposal, type Template } from "../api/client";
import { at, entriesAt, numberAt, textAt, time, words } from "../format";
import { chosenIn, type Choice, identityOf, parametersOf, templateOf, type Understood, written } from "../template";
import { type Intent, useIntent } from "../useIntent";
import { type Resource, useCurrent } from "../useResource";
import { CheckField, IntentForm, isOpen, NOT_CURRENT, Outcome, SelectField, TextField, textProblem, useFields } from "./forms";
import { Assistant } from "./Copilot";
import { actOnAttempt, type AttemptAct, AttemptActed, Attempts } from "./Attempts";
import { act, type Act, Acted, Approved, CheckDraft, ConfigurationReview, Decide, Issues } from "./Review";
import { Badge, Empty, Field, Fields, Hash, Loaded, LOCAL, Table, type Tone } from "./ui";

// Approved is not green: it is about a configuration, and permits no run.
const TONE: Partial<Record<Proposal["status"], Tone>> = {
  INVALID: "bad",
  AWAITING_APPROVAL: "warn",
  APPROVED: "info",
};
export function ProposalStatus({ of }: { of: Proposal["status"] }) {
  return <Badge tone={TONE[of] ?? "neutral"}>{words(of)}</Badge>;
}

type Body = Parameters<typeof createProposal>[0];

/** Has every parameter that was sent, and the same words. The API adds the mesh it assumed. */
function isSent(proposal: Proposal, { parameters, original_request }: Body): boolean {
  return proposal.original_request === (original_request ?? null) &&
    entriesAt(parameters).every(([name, sent]) => {
      const kept = at(proposal.requested_parameters, name);
      return typeof sent === "string" ? kept === sent
        : numberAt(kept, "value") === numberAt(sent, "value") && textAt(kept, "unit") === textAt(sent, "unit");
    }) &&
    entriesAt(proposal.requested_parameters).every(([name]) => name === "mesh" || at(parameters, name) !== undefined);
}

export function Proposals({ item, templates, listsCurrent, records, recordsCurrent, chosen: { proposalId: chosen, executionId }, onChoose }: {
  item: Case;
  templates: Resource<Template[]>;
  /** Of the projects, cases and templates. */
  listsCurrent: boolean;
  records: Resource<CaseRecords>;
  recordsCurrent: boolean;
  chosen: { proposalId: string | null; executionId: string | null };
  onChoose: (proposalId: string, executionId?: string | null) => void;
}) {
  const { resource: proposals, current } = useCurrent(loadProposals, item.id);
  const { intent, completed, submit, repeat, dismiss } =
    useIntent<Body, Proposal>(`proposal:${item.id}`, (proposal) => { onChoose(proposal.id); });
  // One for the whole case: a check or an approval also changes other proposals of it.
  const decision = useIntent<Act, Proposal>(`configuration:${item.id}`, () => {});
  // Likewise. An approval cancels attempts, so while one of these two is open the other has to wait.
  const attempt = useIntent<AttemptAct, Execution>(`execution:${item.id}`, (e) => { onChoose(e.proposal_id, e.id); });
  const all = proposals.state === "ready" ? proposals.value : [];
  const matches = intent.state === "unknown"
    ? all.filter((p) => !intent.request.known.includes(p.id) && isSent(p, intent.request.body)) : [];
  const found = templates.state === "ready" ? templateOf(templates.value, item.template_id) : null;
  const understood = found && !("problem" in found) ? found : null;
  const selected = all.find((p) => p.id === chosen);
  const unread = current && listsCurrent && recordsCurrent ? undefined : NOT_CURRENT;
  return (
    <>
      <section aria-label="New proposal">
        <h3>New proposal</h3>
        <Outcome
          of={intent}
          what="The draft"
          done={(proposal) => <p>A draft was recorded, <code>{proposal.id}</code>. This checked and approved nothing.</p>}
          current={current}
          matches={matches.map((p) => ({ id: p.id, label: "the new draft", open: () => { onChoose(p.id); } }))}
          onRepeat={repeat}
          onDismiss={dismiss}
        />
        <Loaded of={templates} what="the template">
          {() => understood ? (
            <NewProposal
              key={completed}
              item={item}
              template={understood}
              sent={intent.state === "idle" || intent.state === "done" ? undefined : intent.request.body}
              state={intent.state}
              current={current && listsCurrent}
              unassisted={[intent, decision.intent, attempt.intent].some(isOpen)
                ? "The outcome of a request about this case is still open. Nothing can be put in the form until it is known." : unread}
              onSubmit={(body) => { submit(createProposal, body, all.map((p) => p.id)); }}
            />
          ) : <Empty>No proposal can be written. {found && "problem" in found && found.problem}</Empty>}
        </Loaded>
      </section>
      <section aria-label="Proposals">
        <h3>Proposals</h3>
        <Loaded of={proposals} what="the proposals">
          {(value) => (
            <>
              <History of={value} choices={understood?.choices ?? []} chosen={chosen} onChoose={onChoose} />
              {chosen && !selected && (current
                ? <Empty>This case has no proposal with the ID {chosen}.</Empty>
                : <p className="loading" role="status">Reading the records again…</p>)}
            </>
          )}
        </Loaded>
      </section>
      <Acted
        of={decision.intent} all={all} current={current} chosen={chosen}
        onRepeat={decision.repeat} onDismiss={decision.dismiss} onOpen={onChoose}
      />
      <AttemptActed
        of={attempt.intent} chosen={{ proposalId: chosen, executionId }}
        onRepeat={attempt.repeat} onDismiss={attempt.dismiss} onOpen={onChoose}
      />
      {selected && (
        <Selected
          key={selected.id} of={selected} choices={understood?.choices ?? []} all={all} records={records}
          intent={decision.intent} current={current && recordsCurrent}
          busy={isOpen(attempt.intent) ? "The outcome of a request about an attempt of this case is still open. It is shown above." : undefined}
          onSubmit={(of) => { decision.submit(act, of); }}
        />
      )}
      {selected?.decision?.decision === "approved" && (
        <Attempts
          key={`attempts ${selected.id}`} proposal={selected} records={records} intent={attempt.intent}
          current={current && recordsCurrent}
          busy={isOpen(decision.intent) ? "The outcome of a check or a decision about a configuration of this case is still open. It is shown above." : undefined}
          chosen={executionId} onChoose={(id) => { onChoose(selected.id, id); }}
          onSubmit={(of, known) => { attempt.submit(actOnAttempt, of, known); }}
        />
      )}
    </>
  );
}

/** What a changed template changed about a form, or null if everything in it still means the same. */
function changesOf(
  before: Understood, now: Understood, values: Partial<Record<string, string>>, kept: Partial<Record<string, string>>,
): string | null {
  if (!before.choices.some(({ name }) => values[name])) return null;
  const labels = (of: Choice[]) => of.map(({ label }) => label.toLowerCase()).join(", ");
  const lost = before.choices.filter(({ name }) => values[name] && kept[name] === undefined);
  const defaults = now.choices.filter(({ name, unit, fallback }) => {
    const old = before.choices.find((choice) => choice.name === name);
    return !values[name] && (old?.unit !== unit || old?.fallback !== fallback);
  });
  const { version, definition_sha256 } = before.template;
  const same = now.template.version === version && now.template.definition_sha256 === definition_sha256;
  if (lost.length === 0 && defaults.length === 0 && same) return null;
  return [
    lost.length > 0 && `No longer offered, so not chosen any more: ${labels(lost)}.`,
    defaults.length > 0 && `Another default: ${labels(defaults)}.`,
    !same && "It has another version or definition.",
  ].filter(Boolean).join(" ");
}

function NewProposal({ item, template: understood, sent, state, current, unassisted, onSubmit }: {
  item: Case;
  template: Understood;
  sent: Body | undefined;
  state: ReturnType<typeof useIntent>["intent"]["state"];
  current: boolean;
  /** Why the assistant can put nothing in the form now. */
  unassisted: string | undefined;
  onSubmit: (body: Body) => void;
}) {
  const { template, choices } = understood;
  const identity = identityOf(understood);
  // The fields hold positions, which mean something only in the choices that they were made from.
  const [basis, setBasis] = useState(understood);
  /** What a person has to look at again, because it no longer is what was chosen or left to the API. */
  const [changes, setChanges] = useState<string | null>(null);
  const before = sent ? chosenIn(choices, sent.parameters) : {};
  const { values, field, change, ready } = useFields<string>(
    { ...Object.fromEntries(choices.map(({ name }) => [name, before[name] ?? ""])), request: sent?.original_request ?? "", template: "" },
    (all) => ({
      ...Object.fromEntries(choices.map(({ name, label, required }) =>
        [name, required && !all[name] ? `Choose a value for ${label.toLowerCase()}.` : undefined])),
      request: textProblem(all.request ?? "", "text"),
      template: changes !== null && all.template !== identity ? "Look at the choices and defaults, and confirm it here." : undefined,
    }),
  );
  if (identity !== identityOf(basis)) {
    // Before anything is shown or sent: the same values at their new places, and nothing in place of the others.
    const kept = chosenIn(choices, parametersOf(basis.choices, values));
    const found = changesOf(basis, understood, values, kept);
    // A confirmation was about what the form held then, also if the template comes back to what it was.
    change({ ...Object.fromEntries(choices.map(({ name }) => [name, kept[name] ?? ""])), template: "" });
    if (found !== null) setChanges(changes === null || changes.includes(found) ? changes ?? found : `${changes} ${found}`);
    setBasis(understood);
  }
  const request = values.request ?? "";
  return (
    <>
      <Assistant item={item} understood={understood} values={values} current={current} blocked={unassisted} onUse={change} />
      <IntentForm
        label="New proposal" action="Save as draft" intent={state}
        blocked={current ? undefined : NOT_CURRENT}
        onSubmit={() => {
          if (ready()) onSubmit({
            case_id: item.id,
            parameters: parametersOf(choices, values),
            ...(request !== "" && { original_request: request }),
          });
        }}
      >
        <p className="hint">
          {template.name}, version {template.version}. The choices, units and defaults are the ones the
          API gives for this template.
        </p>
        <div className="parameters">
          {choices.map(({ name, label, unit, required, supported, fallback }) => (
            <SelectField
              key={name}
              label={label}
              of={field(name)}
              optional={!required}
              unset={fallback === undefined ? "Choose a value" : `Not stated. Default: ${written(fallback, unit)}`}
              options={supported.map((value, i) => ({ value: String(i), label: written(value, unit) }))}
            />
          ))}
        </div>
        {changes !== null && (
          <CheckField of={field("template")} value={identity}>
            The template changed while this form was open. {changes} I have looked at every choice and default again.
          </CheckField>
        )}
        <TextField
          label="Original request" of={field("request")} optional lines={4}
          hint="Kept word for word, for the record. Nothing reads it: only the parameters above count."
        />
      </IntentForm>
    </>
  );
}

function stated(value: unknown): string | null {
  if (typeof value === "string") return value;
  const number = numberAt(value, "value");
  return number === null ? null : written(number, textAt(value, "unit") ?? undefined);
}

/** What was asked for, in the order of the form. Anything the template does not have comes last. */
function requestedIn(proposal: Proposal, choices: Choice[]): { name: string; label: string; value: unknown }[] {
  const known: { name: string; label: string }[] = choices.map(({ name, label }) => ({ name, label }));
  const rank = (name: string) => (known.findIndex((k) => k.name === name) + known.length + 1) % (known.length + 1);
  return entriesAt(proposal.requested_parameters)
    .map(([name, value]) => ({ name, label: known.find((k) => k.name === name)?.label ?? words(name), value }))
    .sort((a, b) => rank(a.name) - rank(b.name));
}

function History({ of, choices, chosen, onChoose }: {
  of: Proposal[];
  choices: Choice[];
  chosen: string | null;
  onChoose: (proposalId: string) => void;
}) {
  if (of.length === 0) return <Empty>Nothing has been proposed for this case.</Empty>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Proposals, scrollable">
      <Table
        caption={`All proposals of this case, oldest first. ${LOCAL}.`}
        head={["Created", "Status", "Requested", "Original request", "Decision about the configuration"]}
      >
        {of.map((proposal) => (
          <tr key={proposal.id} className={proposal.id === chosen ? "current" : undefined}>
            <th scope="row">
              <button
                type="button" className="link" aria-current={proposal.id === chosen ? "true" : undefined}
                onClick={() => { onChoose(proposal.id); }}
              >
                {time(proposal.created_at)}
              </button>
            </th>
            <td><ProposalStatus of={proposal.status} /></td>
            <td>
              {requestedIn(proposal, choices).map(({ name, label, value }) => <div key={name}>{label}: {stated(value)}</div>)}
            </td>
            <td className="excerpt"><div>{proposal.original_request ?? <span className="missing">None</span>}</div></td>
            <td>
              {proposal.decision
                ? `${words(proposal.decision.decision)} by ${proposal.decision.reviewer}, ${time(proposal.decision.created_at)}`
                : <span className="missing">None</span>}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

function Selected({ of, choices, all, records, intent, current, busy, onSubmit }: {
  of: Proposal;
  choices: Choice[];
  all: Proposal[];
  records: Resource<CaseRecords>;
  intent: Intent<Act, Proposal>;
  current: boolean;
  busy: string | undefined;
  onSubmit: (of: Act) => void;
}) {
  const revision = of.proposed_revision;
  const action = { proposal: of, all, intent, current, busy, onSubmit };
  return (
    <>
      <Request of={of} choices={choices}>
        {of.status === "DRAFT" && <CheckDraft {...action} />}
      </Request>
      {revision && (
        <ConfigurationReview of={of} records={records}>
          {of.status === "AWAITING_APPROVAL" && (
            // Another request, or another state of it, starts with nothing confirmed.
            <Decide
              key={intent.state === "idle" ? "" : `${intent.state} ${intent.request.key}`}
              {...action} digest={revision.configuration_sha256}
            />
          )}
        </ConfigurationReview>
      )}
      {of.status === "APPROVED" && <Approved proposal={of} current={current} />}
    </>
  );
}

function Request({ of, choices, children }: { of: Proposal; choices: Choice[]; children: ReactNode }) {
  const { decision, proposed_revision: revision } = of;
  const omitted = choices.filter(({ name }) => at(of.requested_parameters, name) === undefined);
  return (
    <section aria-label="Selected proposal">
      <h3>Selected proposal</h3>
      <p className="heading"><ProposalStatus of={of.status} /> <code>{of.id}</code></p>
      {of.status === "DRAFT" && (
        <p className="withheld">
          This is a draft. The API has not checked it, there is no configuration to review, and nobody has approved it.
        </p>
      )}
      {of.status === "INVALID" && (
        <div className="withheld">
          <p>The API found this proposal invalid. It cannot be changed. Write a new one instead.</p>
          <Issues of={of} />
        </div>
      )}
      {of.status === "SUPERSEDED" && (
        <p className="withheld">Another proposal of this case replaced this one. For this configuration, write a new proposal.</p>
      )}
      <div className="sides">
        <Fields>
          {requestedIn(of, choices).map(({ name, label, value }) => <Field key={name} label={label}>{stated(value)}</Field>)}
          {omitted.map(({ name, label, unit, fallback }) => (
            <Field key={name} label={label}>
              <span className="missing">Not stated{fallback !== undefined && `, default ${written(fallback, unit)}`}</span>
            </Field>
          ))}
        </Fields>
        <Fields>
          <Field label="Created">{time(of.created_at)}</Field>
          <Field label="Last changed">{time(of.updated_at)}</Field>
          <Field label="Configuration">
            {revision ? <>Revision {revision.revision_number}, <Hash value={revision.configuration_sha256} /></>
              : <span className="missing">None yet</span>}
          </Field>
          <Field label="Decision about the configuration">
            {decision ? words(decision.decision) : <span className="missing">None</span>}
          </Field>
          {decision && (
            <>
              <Field label="Recorded by">{decision.reviewer} ({words(decision.identity_kind)}, unauthenticated)</Field>
              <Field label="Recorded at">{time(decision.created_at)}</Field>
              <Field label="Comment">{decision.comment}</Field>
            </>
          )}
        </Fields>
      </div>
      <h4>Original request</h4>
      {of.original_request === null
        ? <Empty>None was recorded.</Empty>
        : <pre className="verbatim">{of.original_request}</pre>}
      {children}
    </section>
  );
}
