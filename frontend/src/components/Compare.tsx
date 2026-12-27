// SPDX-License-Identifier: Apache-2.0
// The comparison view: choose two runs, in order, and show what the API says about them.
import { useContext } from "react";

import { type Case, loadCase, loadTree, type Run, type Tree } from "../api/client";
import { exact, runName, words } from "../format";
import { choose, type Place, type Role, type Selection, swap } from "../selection";
import { RefreshContext, useResource } from "../useResource";
import { Comparison } from "./Comparison";
import { Empty, Loaded } from "./ui";

const NAME: Record<Role, string> = { reference: "Reference run", other: "Other run" };

export function Compare({ place }: { place: Place }) {
  const { version } = useContext(RefreshContext);
  const tree = useResource(loadTree, "all");
  const { reference, other } = place;
  const chosen = isChosen(reference) && isChosen(other) ? { reference, other } : null;
  // Everything about a pair lives below this key. Another run, the other order, a refresh or a
  // retry replaces all of it in one step, so nothing of the previous answer can stay.
  const request = JSON.stringify([reference.caseId, reference.runId, other.caseId, other.runId, version]);
  return (
    <main tabIndex={0}>
      <h2 className="title">Compare two runs</h2>
      <p className="lead">
        Differences are the other run minus the reference run. The API decides whether two runs
        can be compared.
      </p>
      <Loaded of={tree} what="projects">
        {(value) => (
          <div className="pickers">
            <Picker role="reference" choice={reference} tree={value} />
            <button
              type="button"
              className="swap"
              disabled={!reference.caseId && !other.caseId}
              onClick={swap}
            >
              <span aria-hidden="true">⇄</span> Swap
            </button>
            <Picker role="other" choice={other} tree={value} />
          </div>
        )}
      </Loaded>
      {chosen
        ? <Comparison key={request} request={request} tree={tree} {...chosen} />
        : <Empty>Choose a reference run and another run. They can belong to different cases.</Empty>}
    </main>
  );
}

export type Chosen = { caseId: string; runId: string };
const isChosen = (of: Selection): of is Chosen => of.caseId !== null && of.runId !== null;

function Picker({ role, choice, tree }: { role: Role; choice: Selection; tree: Tree }) {
  const { caseId, runId } = choice;
  const records = useResource(loadCase, caseId);
  const known = tree.some(({ cases }) => cases.some((c) => c.id === caseId));
  const label = (item: Case) => <option key={item.id} value={item.id}>{item.name}</option>;
  return (
    <fieldset className="picker">
      <legend>{NAME[role]}</legend>
      <label>
        Case
        <select
          value={caseId ?? ""}
          onChange={(event) => { choose(role, { caseId: event.target.value || null, runId: null }); }}
        >
          <option value="">Choose a case</option>
          {caseId && !known && <option value={caseId}>Unknown case, {caseId}</option>}
          {tree.filter(({ cases }) => cases.length > 0).map(({ project, cases }) => (
            <optgroup key={project.id} label={project.name}>{cases.map(label)}</optgroup>
          ))}
        </select>
      </label>
      <Loaded of={records} what="the runs">
        {({ runs, revisions }) => runs.length === 0 ? <Empty>No recorded runs.</Empty> : (
          <label>
            Run
            <select
              value={runId ?? ""}
              onChange={(event) => { choose(role, { caseId, runId: event.target.value || null }); }}
            >
              <option value="">Choose one of {runs.length}</option>
              {runId && !runs.some((r) => r.id === runId) && <option value={runId}>Unknown run, {runId}</option>}
              {runs.map((run) => (
                <option key={run.id} value={run.id}>
                  {described(run, revisions.find((r) => r.id === run.revision_id))}
                </option>
              ))}
            </select>
          </label>
        )}
      </Loaded>
    </fieldset>
  );
}

/** All on one line, because an option can hold nothing else. */
function described(run: Run, revision: { angle_of_attack_deg: number; revision_number: number } | undefined) {
  return [
    runName(run),
    words(run.origin),
    words(run.status),
    ...(revision ? [`${exact(revision.angle_of_attack_deg)}°, rev. ${revision.revision_number}`] : []),
    run.id,
  ].join(" · ");
}
