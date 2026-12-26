// SPDX-License-Identifier: Apache-2.0
import { type ReactNode, useState } from "react";

import { loadCase, type Run, type Tree } from "../api/client";
import { runName, words } from "../format";
import { select, type Selection } from "../selection";
import { useResource } from "../useResource";
import { Badge, Empty, Loaded, OriginBadge, Stated, type Tone } from "./ui";

/** Completed is deliberately not green: it does not mean that the results are usable. */
export function executionTone(status: Run["status"]): Tone {
  if (status === "FAILED" || status === "INTERRUPTED") return "bad";
  return status === "COMPLETED" ? "info" : "neutral";
}

export function Explorer({ tree, selection }: { tree: Tree; selection: Selection }) {
  if (tree.length === 0)
    return <Empty>No projects yet. Import the archived results with scripts/app.sh import-baseline.</Empty>;
  return (
    <ul className="tree">
      {tree.map(({ project, cases }) => (
        <Branch
          key={project.id}
          name={project.name}
          label={<strong>{project.name}</strong>}
          note={project.origin === "archive" ? "Archive" : undefined}
        >
          {cases.length === 0 && <Empty>No cases in this project.</Empty>}
          <ul>
            {cases.map((item) => (
              <Branch
                key={item.id}
                name={item.name}
                label={
                  <button
                    type="button"
                    className="node"
                    aria-current={selection.caseId === item.id && !selection.runId ? "true" : undefined}
                    onClick={() => { select(item.id, null); }}
                  >
                    {item.name}
                  </button>
                }
              >
                <Runs caseId={item.id} selection={selection} />
              </Branch>
            ))}
          </ul>
        </Branch>
      ))}
    </ul>
  );
}

function Branch({ name, label, note, children }: {
  name: string;
  label: ReactNode;
  note?: string | undefined;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <li>
      <div className="branch">
        <button
          type="button"
          className="toggle"
          aria-expanded={open}
          aria-label={`Contents of ${name}`}
          onClick={() => { setOpen(!open); }}
        >
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        {label}
        {note && <span className="note">{note}</span>}
      </div>
      {open && children}
    </li>
  );
}

function Runs({ caseId, selection }: { caseId: string; selection: Selection }) {
  const records = useResource(loadCase, caseId);
  return (
    <Loaded of={records} what="runs">
      {({ runs, revisions }) =>
        runs.length === 0 ? <Empty>No recorded runs.</Empty> : (
          <ul>
            {runs.map((run) => {
              const revision = revisions.find((r) => r.id === run.revision_id);
              return (
                <li key={run.id}>
                  <button
                    type="button"
                    className="node run"
                    aria-current={selection.runId === run.id ? "true" : undefined}
                    onClick={() => { select(caseId, run.id); }}
                  >
                    <span className="name">{runName(run)}</span>
                    <span className="facts">
                      <OriginBadge origin={run.origin} />
                      <Badge tone={executionTone(run.status)}>{words(run.status)}</Badge>
                      {revision && (
                        <span className="note">
                          <Stated value={revision.angle_of_attack_deg} unit="°" />, rev. {revision.revision_number}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
    </Loaded>
  );
}
