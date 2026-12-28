// SPDX-License-Identifier: Apache-2.0
import { useContext, useEffect, useMemo, useState } from "react";

import {
  type Artifact,
  type Assessment,
  type Case,
  loadArtifacts,
  loadAssessment,
  loadCase,
  loadReadiness,
  loadTree,
  type Revision,
  type Run,
  type Tree,
} from "../api/client";
import { type Selection, show, usePlace, type View } from "../selection";
import { createIntents, IntentsContext } from "../useIntent";
import { RefreshContext, type Resource, useCurrent, useResource } from "../useResource";
import { Compare } from "./Compare";
import { Details } from "./Details";
import { Explorer } from "./Explorer";
import { Inspector } from "./Inspector";
import { RunOverview } from "./RunOverview";
import { Badge, Empty, Loaded, LOCAL } from "./ui";
import { Workflow } from "./Workflow";

/** Everything the panels show about one run. Each part loads and fails on its own. */
export type RunView = {
  run: Run;
  revision: Revision | undefined;
  assessment: Resource<Assessment | null>;
  artifacts: Resource<Artifact[]>;
};

export function App() {
  const [version, setVersion] = useState(0);
  const [intents] = useState(createIntents); // Above every view, so that leaving one loses none.
  const refresh = useMemo(
    () => ({ version, refresh: () => { setVersion((v) => v + 1); } }),
    [version],
  );
  return (
    <RefreshContext value={refresh}>
      <IntentsContext value={intents}><Workbench refresh={refresh.refresh} /></IntentsContext>
    </RefreshContext>
  );
}

const RECHECK = 15_000;

/** Asks again by itself, so that it does not call an API ready that has since stopped. */
function ApiState() {
  const { version, refresh } = useContext(RefreshContext);
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => { setChecks((n) => n + 1); }, RECHECK);
    return () => { clearInterval(timer); };
  }, []);
  const context = useMemo(() => ({ version: version + checks, refresh }), [version, checks, refresh]);
  return <RefreshContext value={context}><ApiBadge /></RefreshContext>;
}

function ApiBadge() {
  const readiness = useResource(loadReadiness, "api");
  switch (readiness.state) {
    case "ready": {
      const { status, checks } = readiness.value;
      const failed = Object.keys(checks).filter((name) => !checks[name]);
      return status === "ready"
        ? <Badge tone="good">API ready</Badge>
        : <Badge tone="bad">API not ready: {failed.join(", ")}</Badge>;
    }
    case "error":
      return <Badge tone="bad">API unavailable</Badge>;
    default:
      return <Badge tone="neutral">Checking the API</Badge>;
  }
}

const LAYOUT: Record<View, string> = {
  inspect: "workbench",
  compare: "workbench comparing",
  review: "workbench reviewing",
};

function Workbench({ refresh }: { refresh: () => void }) {
  const place = usePlace();
  const view = (name: View, label: string) => (
    <button
      type="button"
      aria-pressed={place.view === name}
      onClick={() => { show(name); }}
    >
      {label}
    </button>
  );
  return (
    <div className={LAYOUT[place.view]}>
      <header>
        <img src="/icon.svg" alt="" width="28" height="28" />
        <h1>Engineering Copilot <span>Workbench</span></h1>
        <span className="mode">{place.view === "review" ? LOCAL : "Read-only"}</span>
        <div className="views" role="group" aria-label="View">
          {view("inspect", "Inspect")}
          {view("compare", "Compare")}
          {view("review", "Review & Execute")}
        </div>
        <div className="api-state" role="status"><ApiState /></div>
        <button type="button" onClick={refresh}>Refresh</button>
      </header>
      {place.view === "inspect" && <Inspect selection={place.inspected} />}
      {place.view === "compare" && <Compare place={place} />}
      {place.view === "review" && <Workflow steps={place.steps} />}
    </div>
  );
}

function Inspect({ selection }: { selection: Selection }) {
  const tree = useResource(loadTree, "all");
  const { resource: records, current } = useCurrent(loadCase, selection.caseId);
  // Only a run that belongs to the selected case. Its ID alone, from the address, is not enough.
  const run = records.state === "ready"
    ? records.value.runs.find((r) => r.id === selection.runId)
    : undefined;
  const { resource: assessment, current: assessed } = useCurrent(loadAssessment, run?.id ?? null);
  const { resource: artifacts, current: listed } = useCurrent(loadArtifacts, run?.id ?? null);
  const revisions = records.state === "ready" ? records.value.revisions : [];
  const view = run && {
    run,
    revision: revisions.find((r) => r.id === run.revision_id),
    assessment,
    artifacts,
  };
  const place = tree.state === "ready" ? locate(tree.value, selection.caseId) : null;

  return (
    <>
      <nav className="explorer" aria-label="Projects, cases and runs">
        <h2>Explorer</h2>
        <Loaded of={tree} what="projects">
          {(value) => <Explorer tree={value} selection={selection} />}
        </Loaded>
      </nav>
      <main tabIndex={0}>
        {place && <p className="place">{place.project} <span aria-hidden="true">›</span> {place.case.name}</p>}
        <Loaded of={records} what="the case" idle="Select a run in the explorer to see its recorded results.">
          {({ runs }) => {
            if (view) return <RunOverview
              key={view.run.id} caseId={selection.caseId} view={view}
              current={current && (assessed || assessment.state === "error") && (listed || artifacts.state === "error")}
            />;
            if (selection.runId)
              return <Empty>This case has no run with the ID {selection.runId}.</Empty>;
            return <CaseOverview of={place?.case} runs={runs.length} revisions={revisions.length} />;
          }}
        </Loaded>
      </main>
      <aside className="inspector" aria-label="Configuration, assessment and warnings" tabIndex={0}>
        <Inspector view={view} revisions={revisions} />
      </aside>
      <Details view={view} records={records} />
    </>
  );
}

export function locate(tree: Tree, caseId: string | null) {
  for (const { project, cases } of tree) {
    const found = cases.find((c) => c.id === caseId);
    if (found) return { project: project.name, case: found };
  }
  return null;
}

function CaseOverview({ of, runs, revisions }: { of: Case | undefined; runs: number; revisions: number }) {
  return (
    <>
      <h2 className="title">{of?.name ?? "Case"}</h2>
      {of?.description && <p>{of.description}</p>}
      <Empty>
        {runs === 0
          ? "No run is recorded for this case. An execution appears here only after its solver has been launched and has ended."
          : `Select one of the ${runs} recorded ${runs === 1 ? "run" : "runs"} in the explorer.`}
        {` Configuration revisions: ${revisions}.`}
      </Empty>
    </>
  );
}
