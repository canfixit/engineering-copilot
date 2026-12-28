// SPDX-License-Identifier: Apache-2.0
import type { ReactNode } from "react";

import type { Assessment, Run } from "../api/client";
import { numberAt, runName, textAt, vectorAt, words } from "../format";
import { runViews } from "../copilot/facts";
import { ready, type Resource } from "../useResource";
import type { RunView } from "./App";
import { Explainer } from "./Copilot";
import { executionTone } from "./Explorer";
import { Figures } from "./Figures";
import { Badge, Loaded, OriginBadge, type Tone, Value } from "./ui";

export function convergenceTone(value: Assessment["numerical_convergence"]): Tone {
  return ({ converged: "good", not_converged: "bad", not_assessable: "warn" } as const)[value];
}

/** `current` is false while any of it is being read again. */
export function RunOverview({ caseId, view, current }: { caseId: string | null; view: RunView; current: boolean }) {
  const { run, revision, assessment, artifacts } = view;
  return (
    <>
      <div className="heading">
        <h2 className="title">{runName(run)}</h2>
        <OriginBadge origin={run.origin} />
      </div>
      <Origin run={run} />
      <States run={run} assessment={assessment} />
      {run.failure && (
        <div className="error">
          <strong>Recorded failure</strong>
          <p>{run.failure}</p>
        </div>
      )}
      <Explainer
        pin={run.id} example="Explain the assessment"
        views={runViews({ caseId, run, revision, assessment: ready(assessment), artifacts: ready(artifacts), current })}
      />
      <section aria-labelledby="results">
        <h3 id="results">Recorded results</h3>
        <Loaded of={assessment} what="the assessment">
          {(value) => value
            ? <Results of={value} />
            : <p className="empty">This run has not been assessed, so there are no results to show.</p>}
        </Loaded>
      </section>
      <section aria-labelledby="figures">
        <h3 id="figures">Figures</h3>
        <Loaded of={artifacts} what="the list of figures">
          {(value) => <Figures artifacts={value} view={view} />}
        </Loaded>
      </section>
    </>
  );
}

export function Origin({ run }: { run: Run }) {
  switch (run.origin) {
    case "synthetic":
      return (
        <div className="synthetic-notice" role="note">
          <strong>Synthetic test data, not CFD.</strong> Something other than the packaged solver
          produced this run. Its values describe no flow, and it can never be compared.
        </div>
      );
    case "archived":
      return <p className="lead">Historical record. This application imported it and did not run it.</p>;
    case "executed":
      return (
        <p className="lead">
          Run through this application. {textAt(run.provenance, "statement")}
        </p>
      );
  }
}

function State({ title, badge, children }: { title: string; badge: ReactNode; children: ReactNode }) {
  return (
    <div className="state" role="group" aria-label={title}>
      <h3>{title}</h3>
      {badge}
      <p>{children}</p>
    </div>
  );
}

function convergenceNote(value: Assessment): string {
  if (value.stable_from_iteration !== null)
    return `Criteria met from iteration ${value.stable_from_iteration}.`;
  return value.reasons.length > 0 ? "See the reasons below." : "No iteration recorded.";
}

/** Three separate facts. None is derived from another, here or in the API. */
export function States({ run, assessment }: { run: Run; assessment: Resource<Assessment | null> }) {
  const value = assessment.state === "ready" ? assessment.value : null;
  const unknown = assessment.state === "ready" ? "Not assessed"
    : assessment.state === "error" ? "Unavailable" : "Loading";
  return (
    <div className="states">
      <State title="Execution" badge={<Badge tone={executionTone(run.status)}>{words(run.status)}</Badge>}>
        {run.exit_code === null ? "No exit code recorded." : `Solver exit code ${run.exit_code}.`}
      </State>
      <State
        title="Numerical convergence"
        badge={value
          ? <Badge tone={convergenceTone(value.numerical_convergence)}>{words(value.numerical_convergence)}</Badge>
          : <Badge tone="neutral">{unknown}</Badge>}
      >
        {value && convergenceNote(value)}
      </State>
      <State
        title="Physical validation"
        badge={value
          ? <Badge tone="warn">{words(value.physical_validation_status)}</Badge>
          : <Badge tone="neutral">{unknown}</Badge>}
      >
        Convergence does not show accuracy.
      </State>
    </div>
  );
}

function Metric({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}{note && <small>{note}</small>}</dd>
    </div>
  );
}

function Results({ of }: { of: Assessment }) {
  if (of.cl === null && of.cd === null)
    return (
      <div className="withheld">
        <strong>No coefficients are reported for this run.</strong>
        <Reasons of={of} />
        <WarningCount of={of} />
      </div>
    );
  const moment = of.pitching_moment;
  return (
    <>
      <dl className="metrics">
        <Metric label="Lift coefficient, Cl"><Value of={of.cl} /></Metric>
        <Metric label="Drag coefficient, Cd"><Value of={of.cd} /></Metric>
        <Metric
          label="Pitching moment, CmPitch"
          note={moment && `Axis ${vectorAt(moment, "openfoam", "axis") ?? "not recorded"}`}
        >
          <Value of={numberAt(moment, "openfoam", "CmPitch")} />
        </Metric>
        <Metric label="Wall y+, mean" note={<>min <Value of={of.yplus_min} />, max <Value of={of.yplus_max} /></>}>
          <Value of={of.yplus_mean} />
        </Metric>
      </dl>
      <WarningCount of={of} />
      {textAt(moment, "convention") && <p className="convention">{textAt(moment, "convention")}</p>}
      <Reasons of={of} />
    </>
  );
}

/** Points to the warnings, which can be out of view, right where the numbers are read. */
function WarningCount({ of }: { of: Assessment }) {
  const count = of.warnings.length;
  if (count === 0) return null;
  return (
    <p className="caution">
      <a href="#warnings">{count} engineering {count === 1 ? "warning applies" : "warnings apply"} to this run</a>
    </p>
  );
}

export function Reasons({ of }: { of: Assessment }) {
  if (of.reasons.length === 0) return null;
  return (
    <ul className="reasons" aria-label="Reasons">
      {of.reasons.map((reason, i) => (
        <li key={i}>{typeof reason === "string" ? reason : JSON.stringify(reason)}</li>
      ))}
    </ul>
  );
}
