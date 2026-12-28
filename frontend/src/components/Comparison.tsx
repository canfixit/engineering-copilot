// SPDX-License-Identifier: Apache-2.0
// One ordered pair of runs. Mounted anew for every request, so all its state belongs to one.
import type { ReactNode } from "react";

import {
  type ApiError,
  type Artifact,
  type CaseRecords,
  type Comparison as Answer,
  contentUrl,
  loadArtifacts,
  loadAssessment,
  loadCase,
  loadComparison,
  type PairId,
  type Tree,
} from "../api/client";
import { exact, percent, rounded, runName, signed, textAt, words } from "../format";
import { pairViews } from "../copilot/facts";
import { type Compared, isCompared, type PairRun } from "../pair";
import { type Role, select } from "../selection";
import { settingsOf } from "../settings";
import { ready, type Resource, useResource } from "../useResource";
import { locate } from "./App";
import type { Chosen } from "./Compare";
import { Explainer } from "./Copilot";
import { ComparisonCharts } from "./ComparisonCharts";
import { ComparisonFields } from "./ComparisonFields";
import { executionTone } from "./Explorer";
import { Warning } from "./Inspector";
import { convergenceTone, Reasons } from "./RunOverview";
import { Settings } from "./Settings";
import { Badge, Digits, Empty, Hash, Loaded, OriginBadge, Table } from "./ui";

const HEAD: Record<Role, string> = { reference: "Reference", other: "Other" };
type Side = { role: Role; caseId: string; case: Resource<CaseRecords>; missing: boolean; view: PairRun | null };

function useSide(role: Role, { caseId, runId }: Chosen): Side {
  const records = useResource(loadCase, caseId);
  const found = records.state === "ready" ? records.value : null;
  // Only a run that belongs to the chosen case, as in the individual view.
  const run = found?.runs.find((r) => r.id === runId);
  const assessment = useResource(loadAssessment, run?.id ?? null);
  const artifacts = useResource(loadArtifacts, run?.id ?? null);
  const revision = found?.revisions.find((r) => r.id === run?.revision_id);
  return {
    role,
    caseId,
    case: records,
    missing: found !== null && !run,
    view: run ? { role, run, revision, assessment, artifacts } : null,
  };
}

export function Comparison({ request, tree, ...chosen }: {
  request: string;
  tree: Resource<Tree>;
  reference: Chosen;
  other: Chosen;
}) {
  const reference = useSide("reference", chosen.reference);
  const other = useSide("other", chosen.other);
  const pair: PairId | null = reference.view && other.view ? `${reference.view.run.id} ${other.view.run.id}` : null;
  const comparison = useResource(loadComparison, pair);
  const sides = [reference, other];
  const answer = comparison.state === "ready" ? comparison.value : null;
  return (
    <>
      {sides.map((side) => (
        <SideState key={side.role} of={side} runId={chosen[side.role].runId} />
      ))}
      <section aria-labelledby="outcome">
        <h3 id="outcome">Comparison</h3>
        {/* Here before its content, so that the outcome is announced when it arrives. */}
        <div role="status">
          {comparison.state === "loading" && <p className="loading">Asking the API to compare the runs…</p>}
          {answer && (isCompared(answer)
            ? <p className="outcome"><strong>Compared.</strong> Every check of the API passed for this pair.</p>
            : <Withheld of={answer} />)}
        </div>
        {comparison.state === "idle" && (
          <Empty>Nothing is compared until both runs have been found.</Empty>
        )}
        {comparison.state === "error" && <Refused error={comparison.error} />}
        {answer && isCompared(answer) && <Differences of={answer} />}
        {answer && isCompared(answer) && answer.warnings.length > 0 && (
          <p className="caution">
            <a href="#pair-warnings">
              {answer.warnings.length} engineering {answer.warnings.length === 1 ? "warning applies" : "warnings apply"} to these runs
            </a>
          </p>
        )}
      </section>
      {reference.view && other.view && (
        // All of it was read for this request, or is not here yet.
        <Explainer
          pin={request} example="Explain the comparison"
          views={pairViews({ reference: recordsOf(reference.caseId, reference.view), other: recordsOf(other.caseId, other.view), answer: ready(comparison), current: true })}
        />
      )}
      {answer && isCompared(answer) && reference.view && other.view && (
        <Eligible request={request} comparison={answer} reference={reference.view} other={other.view} />
      )}
      {reference.view && other.view && <Runs of={[reference.view, other.view]} tree={tree} caseIds={[reference.caseId, other.caseId]} />}
      {answer && <Checks of={answer} />}
      {answer && <Warnings of={answer} />}
      {reference.view && other.view && <Configurations reference={reference.view} other={other.view} />}
      {reference.view && other.view && <Evidence of={[reference.view, other.view]} answer={answer} />}
    </>
  );
}

const recordsOf = (caseId: string, { run, revision, assessment, artifacts }: PairRun) =>
  ({ caseId, run, revision, assessment: ready(assessment), artifacts: ready(artifacts) });

function SideState({ of, runId }: { of: Side; runId: string }) {
  if (of.missing)
    return <Empty>{HEAD[of.role]} run: the chosen case has no run with the ID {runId}.</Empty>;
  if (of.case.state === "ready") return null;
  return <Loaded of={of.case} what={`the ${of.role} run`}>{() => null}</Loaded>;
}

/** The only place that hands a pair to its charts and fields. */
function Eligible({ request, comparison, reference, other }: {
  request: string;
  comparison: Compared;
  reference: PairRun;
  other: PairRun;
}) {
  const pair = { request, comparison, reference, other };
  return (
    <>
      <section aria-labelledby="pair-charts">
        <h3 id="pair-charts">Charts</h3>
        <ComparisonCharts pair={pair} />
      </section>
      <section aria-labelledby="pair-fields">
        <h3 id="pair-fields">Pressure and velocity fields</h3>
        <ComparisonFields pair={pair} />
      </section>
    </>
  );
}

function Refused({ error }: { error: ApiError }) {
  return (
    <Loaded
      of={{ state: "error", error }}
      what="the comparison"
      title={error.status === null
        ? "The comparison could not be requested."
        : `The API did not compare these runs. It answered with an error, status ${error.status}.`}
    >
      {() => null}
    </Loaded>
  );
}

function Withheld({ of }: { of: Answer }) {
  const failed = of.compatibility.filter((c) => !c.passed);
  const [reasons, checks] = [of.reasons.length, of.compatibility.length];
  return (
    <div className="withheld outcome">
      <strong>Comparison withheld</strong>
      <p>
        The API answered, and does not compare these runs. No coefficients, differences, charts or
        fields are shown for this pair.
      </p>
      <p>
        {reasons === 1 ? "1 reason, listed below." : `${reasons} reasons, all listed below.`}{" "}
        {failed.length > 0 ? `${failed.length} of ${checks} compatibility checks failed.`
          : checks > 0 ? `All ${checks} compatibility checks passed.` : "The API reported no compatibility check."}
      </p>
      <ul className="run-states" aria-label="State of each run">
        {of.runs.map((run) => (
          <li key={run.role}>
            <strong>{HEAD[run.role]} run</strong> <OriginBadge origin={run.origin} />{" "}
            <span>Execution: <Badge tone={executionTone(run.execution_status)}>{words(run.execution_status)}</Badge></span>{" "}
            <span>
              Numerical convergence:{" "}
              {run.numerical_convergence
                ? <Badge tone={convergenceTone(run.numerical_convergence)}>{words(run.numerical_convergence)}</Badge>
                : <Badge tone="neutral">Not assessed</Badge>}
            </span>{" "}
            <span>
              Physical validation:{" "}
              {run.physical_validation_status
                ? <Badge tone="warn">{words(run.physical_validation_status)}</Badge>
                : <Badge tone="neutral">Not assessed</Badge>}
            </span>
          </li>
        ))}
      </ul>
      <h4>Reasons</h4>
      <ul className="reasons" aria-label="Reasons for withholding">
        {of.reasons.map((reason, i) => <li key={i}>{reason}</li>)}
      </ul>
      {failed.length > 0 && (
        <>
          <h4>Failed checks</h4>
          <ul className="reasons" aria-label="Failed checks">
            {failed.map((c) => <li key={c.check}>{words(c.check)}{c.detail && `: ${c.detail}`}</li>)}
          </ul>
        </>
      )}
    </div>
  );
}

/** For reading, with the exact value below it. */
function Both({ read, exactly }: { read: string; exactly: string }) {
  return <>{<Digits>{read}</Digits>}<small><Digits>{exactly}</Digits></small></>;
}

function Differences({ of }: { of: Compared }) {
  return (
    // Its numbers do not wrap, so on a narrow screen it scrolls here and leaves the page in place.
    <div className="scroll" role="region" aria-label="Table of differences" tabIndex={0}>
      <Table
        caption={<>Differences, other minus reference<small>Exact values are below the rounded ones.</small></>}
        head={["Coefficient", "Reference", "Other", "Difference", "Relative to the reference"]}
      >
        {([["Cl", "Lift", of.differences.cl], ["Cd", "Drag", of.differences.cd]] as const).map(([name, what, change]) => (
          <tr key={name}>
            <th scope="row">{name} <small>{what}</small></th>
            <td className="number"><Both read={rounded(change.reference)} exactly={exact(change.reference)} /></td>
            <td className="number"><Both read={rounded(change.other)} exactly={exact(change.other)} /></td>
            <td className="number difference">
              <Both read={signed(change.absolute_difference)} exactly={signed(change.absolute_difference, exact)} />
            </td>
            <td className={change.relative_difference === null ? "remark" : "number difference"}>
              {change.relative_difference !== null && (
                <Both read={percent(change.relative_difference)} exactly={signed(change.relative_difference, exact)} />
              )}
              {change.relative_difference_note ?? (change.relative_difference === null && "Not reported.")}
            </td>
          </tr>
        ))}
      </Table>
    </div>
  );
}

/** A row of the run table: the same fact about both runs. */
function Row({ label, of, children }: { label: string; of: PairRun[]; children: (side: PairRun, i: number) => ReactNode }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      {of.map((side, i) => <td key={side.role}>{children(side, i) ?? <span className="missing">Not recorded</span>}</td>)}
    </tr>
  );
}

function Runs({ of, tree, caseIds }: { of: PairRun[]; tree: Resource<Tree>; caseIds: string[] }) {
  const synthetic = of.filter(({ run }) => run.origin === "synthetic");
  return (
    <section aria-labelledby="pair-runs">
      <h3 id="pair-runs">Runs</h3>
      {synthetic.length > 0 && (
        <div className="synthetic-notice" role="note">
          <strong>Synthetic test data, not CFD:</strong>{" "}
          {synthetic.map(({ role }) => `${role} run`).join(" and ")}. Its values describe no flow.
        </div>
      )}
      <Table caption="Execution, convergence and validation are separate facts" head={["Fact", HEAD.reference, HEAD.other]}>
        <Row label="Case" of={of}>
          {(_, i) => {
            const place = tree.state === "ready" ? locate(tree.value, caseIds[i] ?? null) : null;
            return place ? <>{place.case.name}<small>{place.project}</small></> : caseIds[i];
          }}
        </Row>
        <Row label="Run" of={of}>
          {({ run }, i) => (
            <>
              {runName(run)}{" "}
              <button type="button" className="link" onClick={() => { select(caseIds[i] ?? "", run.id); }}>
                Inspect this run
              </button>
            </>
          )}
        </Row>
        <Row label="Run ID" of={of}>{({ run }) => <code>{run.id}</code>}</Row>
        <Row label="Origin" of={of}>
          {({ run }) => (
            <>
              <OriginBadge origin={run.origin} />
              {run.execution_id && <small>Execution <code>{run.execution_id}</code></small>}
              {textAt(run.provenance, "statement") && <small>{textAt(run.provenance, "statement")}</small>}
            </>
          )}
        </Row>
        <Row label="Configuration" of={of}>
          {({ revision }) => revision && (
            <>Revision {revision.revision_number}<small>SHA-256 <Hash value={revision.configuration_sha256} /></small></>
          )}
        </Row>
        <Row label="Execution" of={of}>
          {({ run }) => (
            <>
              <Badge tone={executionTone(run.status)}>{words(run.status)}</Badge>
              <small>{run.exit_code === null ? "No exit code recorded." : `Solver exit code ${run.exit_code}.`}</small>
              {run.failure && <small>Recorded failure: {run.failure}</small>}
            </>
          )}
        </Row>
        <Row label="Numerical convergence" of={of}>
          {({ assessment }) => (
            <Loaded of={assessment} what="the assessment">
              {(value) => value ? (
                <>
                  <Badge tone={convergenceTone(value.numerical_convergence)}>{words(value.numerical_convergence)}</Badge>
                  {value.stable_from_iteration !== null && (
                    <small>Criteria met from iteration {value.stable_from_iteration}.</small>
                  )}
                  <Reasons of={value} />
                </>
              ) : <Badge tone="neutral">Not assessed</Badge>}
            </Loaded>
          )}
        </Row>
        <Row label="Physical validation" of={of}>
          {({ assessment }) => assessment.state === "ready"
            ? assessment.value
              ? <Badge tone="warn">{words(assessment.value.physical_validation_status)}</Badge>
              : <Badge tone="neutral">Not assessed</Badge>
            : <Badge tone="neutral">{assessment.state === "error" ? "Unavailable" : "Loading"}</Badge>}
        </Row>
      </Table>
    </section>
  );
}

function Checks({ of }: { of: Answer }) {
  return (
    <section aria-labelledby="pair-checks">
      <h3 id="pair-checks">Compatibility</h3>
      <Table caption="Every check the API made of this pair" head={["Check", "Result", "Detail"]}>
        {of.compatibility.map((c) => (
          <tr key={c.check}>
            <th scope="row">{words(c.check)}</th>
            <td><Badge tone={c.passed ? "good" : "bad"}>{c.passed ? "Passed" : "Failed"}</Badge></td>
            <td>{c.detail ?? <span className="note">None given</span>}</td>
          </tr>
        ))}
      </Table>
    </section>
  );
}

function Warnings({ of }: { of: Answer }) {
  return (
    <section aria-labelledby="pair-warnings">
      <h3 id="pair-warnings">Engineering warnings</h3>
      {of.warnings.length === 0 ? <Empty>The API gave no warnings for these runs.</Empty> : (
        <ul className="warnings">
          {of.warnings.map(({ warning, run_ids }, i) => (
            <Warning key={i} of={warning}>
              <p className="affected">
                Applies to:{" "}
                {run_ids.map((id, n) => {
                  const run = of.runs.find((r) => r.run_id === id);
                  return (
                    <span key={id}>
                      {n > 0 && ", "}
                      {run && `${run.role} run `}<code>{id}</code>
                    </span>
                  );
                })}
              </p>
            </Warning>
          ))}
        </ul>
      )}
    </section>
  );
}

function Configurations({ reference, other }: { reference: PairRun; other: PairRun }) {
  const absent = [reference, other].filter(({ revision }) => !revision);
  const settings = settingsOf(reference.revision?.configuration, other.revision?.configuration);
  const [changed, same] = [settings.filter((s) => !s.same), settings.filter((s) => s.same)];
  return (
    <section aria-labelledby="pair-configuration">
      <h3 id="pair-configuration">Configuration</h3>
      {absent.length > 0
        ? <Empty>The configuration of the {absent.map(({ role }) => role).join(" and ")} run is not in its case.</Empty>
        : (
          <>
            {changed.length === 0
              ? <Empty>The recorded configurations are the same.</Empty>
              : <Settings caption="Values that are not the same" of={changed} reference={HEAD.reference} other={HEAD.other} />}
            {same.length > 0 && (
              <details>
                <summary>{same.length} values that are the same</summary>
                <Settings caption="Values that are the same" of={same} reference={HEAD.reference} other={HEAD.other} />
              </details>
            )}
          </>
        )}
    </section>
  );
}

function Evidence({ of, answer }: { of: PairRun[]; answer: Answer | null }) {
  return (
    <section aria-labelledby="pair-evidence">
      <h3 id="pair-evidence">Evidence</h3>
      <div className="sides">
        {of.map((side) => (
          <div key={side.role}>
            <h4>{HEAD[side.role]} run, {runName(side.run)}</h4>
            <Loaded of={side.artifacts} what={`the evidence of the ${side.role} run`}>
              {(artifacts) => (
                <Files
                  artifacts={artifacts}
                  required={answer?.runs.find((r) => r.role === side.role)?.evidence ?? null}
                />
              )}
            </Loaded>
          </div>
        ))}
      </div>
    </section>
  );
}

function Files({ artifacts, required }: {
  artifacts: Artifact[];
  required: Answer["runs"][number]["evidence"] | null;
}) {
  const unavailable = artifacts.filter((a) => a.availability !== "available");
  return (
    <>
      {required && (required.length === 0
        ? <Empty>No evidence that a comparison requires is recorded for this run.</Empty>
        : (
          <Table caption="Evidence the comparison requires" head={["File", "SHA-256"]}>
            {required.map(({ artifact_id, name, sha256 }) => (
              <tr key={artifact_id}>
                <td className="path">
                  {artifacts.some((a) => a.id === artifact_id && a.availability === "available")
                    ? <a href={contentUrl(artifact_id)} target="_blank" rel="noreferrer">{name}</a>
                    : <>{name} <Badge tone="neutral">Unavailable</Badge></>}
                </td>
                <td><Hash value={sha256} /></td>
              </tr>
            ))}
          </Table>
        ))}
      {unavailable.length === 0
        ? <p className="note">All {artifacts.length} evidence records of this run are listed as available.</p>
        : (
          <details>
            <summary>{unavailable.length} of {artifacts.length} evidence records are unavailable</summary>
            <ul>
              {unavailable.map((a) => <li key={a.id}>{a.name}<small>{a.unavailable_reason ?? "No reason recorded."}</small></li>)}
            </ul>
          </details>
        )}
    </>
  );
}
