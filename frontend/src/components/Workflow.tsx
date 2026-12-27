// SPDX-License-Identifier: Apache-2.0
// Review & Execute: a project, a case in it, and the proposals for that case. Every record is
// chosen in the address and shown only under the one it belongs to.
import { type ReactNode, useContext, useMemo, useState } from "react";

import {
  type Case, createCase, createProject, loadCase, loadTemplates, loadTree, type Project, type Template, type Tree,
} from "../api/client";
import { review, select, type Steps } from "../selection";
import { templateForNew } from "../template";
import { useIntent, useSettled } from "../useIntent";
import { RefreshContext, type Resource, useCurrent } from "../useResource";
import { Revisions } from "./Details";
import { IntentForm, NOT_CURRENT, Outcome, TextField, textProblem, useFields } from "./forms";
import { Proposals } from "./Proposals";
import { Empty, Loaded, LOCAL } from "./ui";

/** Reads everything here again after each outcome, whatever it was and wherever it arrived. */
export function Workflow({ steps }: { steps: Steps }) {
  const { version, refresh } = useContext(RefreshContext);
  const settled = useSettled();
  const context = useMemo(() => ({ version: version + settled, refresh }), [version, settled, refresh]);
  return (
    <RefreshContext value={context}>
      <main tabIndex={0}>
        <h2 className="title">Review & Execute</h2>
        <p className="lead">
          Write down what should be simulated, as a proposal for one case. Have it checked, review the exact
          configuration, and approve or reject it. Then ask for an attempt, and authorise or reject its plan. Nothing here
          starts a solver: a person does that at the terminal, with an approval typed there.
        </p>
        <p className="local"><strong>{LOCAL}.</strong> Anyone who uses this computer can record things here.</p>
        <Chosen steps={steps} />
      </main>
    </RefreshContext>
  );
}

function Chosen({ steps }: { steps: Steps }) {
  const { resource: tree, current } = useCurrent(loadTree, "all");
  const { resource: templates, current: templatesCurrent } = useCurrent(loadTemplates, "all");
  const branch = tree.state === "ready" ? tree.value.find(({ project }) => project.id === steps.projectId) : undefined;
  const item = branch?.cases.find((c) => c.id === steps.caseId);
  return (
    <>
      <Loaded of={tree} what="projects">
        {(value) => (
          <div className="choosers">
            <ProjectStep tree={value} current={current} chosen={steps.projectId} />
            {branch && (
              <CaseStep
                key={branch.project.id}
                project={branch.project}
                cases={branch.cases}
                current={current && templatesCurrent}
                chosen={steps.caseId}
                templates={templates}
              />
            )}
          </div>
        )}
      </Loaded>
      {tree.state === "ready" && !branch && (steps.projectId === null
        ? <Empty>Choose a project, or create one.</Empty>
        : <Unknown current={current}>There is no project with the ID {steps.projectId}.</Unknown>)}
      {branch && !item && (steps.caseId === null
        ? <Empty>Choose a case of this project, or create one.</Empty>
        : <Unknown current={current}>This project has no case with the ID {steps.caseId}.</Unknown>)}
      {branch && item && (
        <CaseWork
          key={item.id} project={branch.project} item={item} templates={templates}
          current={current && templatesCurrent} proposalId={steps.proposalId} executionId={steps.executionId}
        />
      )}
    </>
  );
}

/** A record that was just created is not in the lists until they have been read again. */
function Unknown({ current, children }: { current: boolean; children: ReactNode }) {
  return current ? <Empty>{children}</Empty> : <p className="loading" role="status">Reading the records again…</p>;
}

/** Names do not have to be unique, so equal ones also have the start of their ID. */
function named(item: { id: string; name: string }, all: { name: string }[]): string {
  return all.filter((a) => a.name === item.name).length > 1 ? `${item.name} (${item.id.slice(0, 8)})` : item.name;
}

function Chooser({ label, items, chosen, onChoose }: {
  label: string;
  items: { id: string; name: string }[];
  chosen: string | null;
  onChoose: (id: string | null) => void;
}) {
  return (
    <label className="chooser">
      {label}
      <select value={chosen ?? ""} onChange={(event) => { onChoose(event.target.value || null); }}>
        <option value="">Choose one of {items.length}</option>
        {chosen && !items.some((item) => item.id === chosen) && <option value={chosen}>Unknown, {chosen}</option>}
        {items.map((item) => <option key={item.id} value={item.id}>{named(item, items)}</option>)}
      </select>
    </label>
  );
}

type NewRecord = { name: string; description?: string | null };
/** The two fields that a new project and a new case have in common. */
function useNewRecord(sent: NewRecord | undefined) {
  const fields = useFields(
    { name: sent?.name ?? "", description: sent?.description ?? "" },
    ({ name, description }) => ({ name: textProblem(name, "name"), description: textProblem(description, "text") }),
  );
  const { name, description } = fields.values;
  return { ...fields, body: { name: name.trim(), ...(description.trim() && { description }) } };
}
const isNew = (sent: NewRecord, known: readonly string[]) => (item: { id: string; name: string; description: string | null }) =>
  !known.includes(item.id) && item.name === sent.name && item.description === (sent.description ?? null);

type ProjectBody = Parameters<typeof createProject>[0];
function ProjectStep({ tree, current, chosen }: { tree: Tree; current: boolean; chosen: string | null }) {
  const [open, setOpen] = useState(false);
  const { intent, completed, submit, repeat, dismiss } = useIntent<ProjectBody, Project>("project", (project) => {
    setOpen(false);
    review({ projectId: project.id });
  });
  const projects = tree.map(({ project }) => project);
  const matches = intent.state === "unknown" ? projects.filter(isNew(intent.request.body, intent.request.known)) : [];
  return (
    <section aria-label="Project">
      <h3>Project</h3>
      <Chooser label="Project" items={projects} chosen={chosen} onChoose={(id) => { review({ projectId: id }); }} />
      <Outcome
        of={intent}
        what="The project"
        done={(project) => <p>Project <strong>{project.name}</strong> was recorded.</p>}
        current={current}
        matches={matches.map((p) => ({ id: p.id, label: p.name, open: () => { review({ projectId: p.id }); } }))}
        onRepeat={repeat}
        onDismiss={dismiss}
      />
      <details open={open} onToggle={(event) => { setOpen(event.currentTarget.open); }}>
        <summary>New project</summary>
        <NewProject
          key={completed}
          sent={intent.state === "idle" || intent.state === "done" ? undefined : intent.request.body}
          state={intent.state}
          current={current}
          onSubmit={(body) => { submit(createProject, body, projects.map((p) => p.id)); }}
        />
      </details>
    </section>
  );
}

function NewProject({ sent, state, current, onSubmit }: {
  sent: ProjectBody | undefined;
  state: ReturnType<typeof useIntent>["intent"]["state"];
  current: boolean;
  onSubmit: (body: ProjectBody) => void;
}) {
  const { field, ready, body } = useNewRecord(sent);
  return (
    <IntentForm
      label="New project" action="Create project" intent={state}
      blocked={current ? undefined : NOT_CURRENT}
      onSubmit={() => { if (ready()) onSubmit(body); }}
    >
      <TextField label="Project name" of={field("name")} />
      <TextField label="Description" of={field("description")} optional lines={2} />
    </IntentForm>
  );
}

type CaseBody = Parameters<typeof createCase>[0];
function CaseStep({ project, cases, current, chosen, templates }: {
  project: Project;
  cases: Case[];
  current: boolean;
  chosen: string | null;
  templates: Resource<Template[]>;
}) {
  const [open, setOpen] = useState(false);
  const { intent, completed, submit, repeat, dismiss } = useIntent<CaseBody, Case>(`case:${project.id}`, (item) => {
    setOpen(false);
    review({ projectId: project.id, caseId: item.id });
  });
  const go = (caseId: string | null) => { review({ projectId: project.id, caseId }); };
  const matches = intent.state === "unknown" ? cases.filter(isNew(intent.request.body, intent.request.known)) : [];
  return (
    <section aria-label="Case">
      <h3>Case</h3>
      <Chooser label={`Case in ${project.name}`} items={cases} chosen={chosen} onChoose={go} />
      <Outcome
        of={intent}
        what="The case"
        done={(item) => <p>Case <strong>{item.name}</strong> was recorded.</p>}
        current={current}
        matches={matches.map((c) => ({ id: c.id, label: c.name, open: () => { go(c.id); } }))}
        onRepeat={repeat}
        onDismiss={dismiss}
      />
      <details open={open} onToggle={(event) => { setOpen(event.currentTarget.open); }}>
        <summary>New case</summary>
        <Loaded of={templates} what="the templates">
          {(value) => {
            const found = templateForNew(value);
            if ("problem" in found) return <Empty>No case can be created. {found.problem}</Empty>;
            return (
              <NewCase
                key={completed}
                template={found.template}
                projectId={project.id}
                sent={intent.state === "idle" || intent.state === "done" ? undefined : intent.request.body}
                state={intent.state}
                current={current}
                onSubmit={(body) => { submit(createCase, body, cases.map((c) => c.id)); }}
              />
            );
          }}
        </Loaded>
      </details>
    </section>
  );
}

function NewCase({ template, projectId, sent, state, current, onSubmit }: {
  template: Template;
  projectId: string;
  sent: CaseBody | undefined;
  state: ReturnType<typeof useIntent>["intent"]["state"];
  current: boolean;
  onSubmit: (body: CaseBody) => void;
}) {
  const { field, ready, body } = useNewRecord(sent);
  return (
    <IntentForm
      label="New case" action="Create case" intent={state}
      blocked={current ? undefined : NOT_CURRENT}
      onSubmit={() => { if (ready()) onSubmit({ project_id: projectId, template_id: template.id, ...body }); }}
    >
      <p className="hint">Template: {template.name}, version {template.version}, solved with {template.solver}.</p>
      <TextField label="Case name" of={field("name")} />
      <TextField label="Description" of={field("description")} optional lines={2} />
    </IntentForm>
  );
}

function CaseWork({ project, item, templates, current, proposalId, executionId }: {
  project: Project;
  item: Case;
  templates: Resource<Template[]>;
  current: boolean;
  proposalId: string | null;
  executionId: string | null;
}) {
  const { resource: records, current: recordsCurrent } = useCurrent(loadCase, item.id);
  return (
    <>
      <p className="place">{project.name} <span aria-hidden="true">›</span> {item.name}</p>
      {item.description && <p>{item.description}</p>}
      <Proposals
        item={item} templates={templates} listsCurrent={current} records={records} recordsCurrent={recordsCurrent}
        chosen={{ proposalId, executionId }}
        onChoose={(id, attemptId) => {
          review({ projectId: project.id, caseId: item.id, proposalId: id, executionId: attemptId ?? null });
        }}
      />
      <section aria-label="Stored configurations">
        <h3>Stored configurations</h3>
        <Loaded of={records} what="the revisions">
          {({ revisions, runs }) => (
            <>
              <p className="lead">A revision never changes. A proposal gets one when it is checked, not as a draft.</p>
              <div className="scroll" tabIndex={0} role="region" aria-label="Revisions, scrollable">
                <Revisions of={revisions} current={undefined} />
              </div>
              <button type="button" className="secondary" onClick={() => { select(item.id, null); }}>
                Inspect this case and its recorded runs ({runs.length})
              </button>
            </>
          )}
        </Loaded>
      </section>
    </>
  );
}
