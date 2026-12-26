// SPDX-License-Identifier: Apache-2.0
import { type ReactNode, useState } from "react";

import {
  type Artifact,
  type Assessment,
  type CaseRecords,
  contentUrl,
  loadEvents,
  type Revision,
  type Run,
} from "../api/client";
import { at, bytes, entriesAt, MISSING, numberAt, textAt, time, vectorAt, words } from "../format";
import { type Resource, useResource } from "../useResource";
import type { RunView } from "./App";
import { Badge, Empty, Field, Fields, Hash, Loaded, OriginBadge, Stated, Tabs, Value } from "./ui";

export function Details({ view, records }: {
  view: RunView | undefined;
  records: Resource<CaseRecords>;
}) {
  const [active, setActive] = useState("analysis");
  const [open, setOpen] = useState(true);
  const forRun = (content: (v: RunView) => ReactNode) => () =>
    view ? content(view) : <Empty>Select a run.</Empty>;
  return (
    <section className={open ? "details" : "details closed"} aria-label="Analysis and evidence">
      <Tabs
        label="Analysis and evidence"
        active={active}
        onChange={(id) => { setActive(id); setOpen(true); }}
        open={open}
        extra={
          <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); }}>
            {open ? "Hide panel" : "Show panel"}
          </button>
        }
        tabs={[
          {
            id: "analysis",
            label: "Analysis",
            content: forRun((v) => (
              <Loaded of={v.assessment} what="the analysis">
                {(value) => value ? <Analysis of={value} /> : <Empty>This run has not been assessed.</Empty>}
              </Loaded>
            )),
          },
          {
            id: "evidence",
            label: "Evidence",
            content: forRun((v) => (
              <Loaded of={v.artifacts} what="the evidence list">
                {(value) => <Evidence key={v.run.id} artifacts={value} />}
              </Loaded>
            )),
          },
          { id: "events", label: "Events", content: forRun((v) => <Events runId={v.run.id} />) },
          { id: "provenance", label: "Provenance", content: forRun((v) => <Provenance run={v.run} />) },
          {
            id: "revisions",
            label: "Revisions",
            content: () => (
              <Loaded of={records} what="the revisions" idle="Select a case.">
                {({ revisions }) => <Revisions of={revisions} current={view?.run.revision_id} />}
              </Loaded>
            ),
          },
        ]}
      />
    </section>
  );
}

function Table({ caption, head, children }: { caption: ReactNode; head: string[]; children: ReactNode }) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const ORDER = ["p", "Ux", "Uy", "k", "omega", "Cl", "Cd"];
const COEFFICIENTS = new Set(["Cl", "Cd"]);

function Analysis({ of }: { of: Assessment }) {
  const limits = entriesAt(of.criteria, "limits")
    .sort(([a], [b]) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const pressure = of.pressure_integration;
  const moment = of.pitching_moment;
  const tolerance = numberAt(pressure, "tolerance");
  return (
    <div className="tables">
      <Table caption="Convergence criteria over the final window" head={["Quantity", "Limit, below", "Recorded"]}>
        {limits.map(([name, limit]) => (
          <tr key={name}>
            <th scope="row">{name} <small>{COEFFICIENTS.has(name) ? "peak to peak" : "highest initial residual"}</small></th>
            <td>{typeof limit === "number" ? <Stated value={limit} /> : String(limit)}</td>
            <td><Value of={numberAt(of.final_window, name)} /></td>
          </tr>
        ))}
      </Table>
      {pressure
        ? (
          <Table
            caption={<>Pressure force, integrated independently{tolerance !== null && <small>Tolerance <Stated value={tolerance} /></small>}</>}
            head={["Coefficient", "Solver", "Independent", "Difference"]}
          >
            {["Cl", "Cd"].map((name) => (
              <tr key={name}>
                <th scope="row">{name}, pressure part</th>
                {["solver", "independent", "absolute_difference"].map((source) => (
                  <td key={source}><Value of={numberAt(pressure, source, name)} /></td>
                ))}
              </tr>
            ))}
          </Table>
        )
        : <Empty>No independent pressure integration is recorded for this run.</Empty>}
      {moment && (
        <Table caption={<>Pitching moment<small>Centre {vectorAt(moment, "centre") ?? "not recorded"}</small></>} head={["Quantity", "Axis", "Value"]}>
          {["CmPitch", "CmPitch_pressure", "CmPitch_viscous"].map((name) => (
            <tr key={name}>
              <th scope="row">{name} <small>OpenFOAM</small></th>
              <td>{vectorAt(moment, "openfoam", "axis") ?? MISSING}</td>
              <td><Value of={numberAt(moment, "openfoam", name)} /></td>
            </tr>
          ))}
          <tr>
            <th scope="row">Cm_z_pressure <small>independent</small></th>
            <td>{vectorAt(moment, "independent", "axis") ?? MISSING}</td>
            <td><Value of={numberAt(moment, "independent", "Cm_z_pressure")} /></td>
          </tr>
        </Table>
      )}
      {of.surface && (
        <Table
          caption="Aerofoil surface"
          head={["Side", "Minimum Cp", "at x/c", "Faces with y+ below 30", "Share of length, %"]}
        >
          {entriesAt(of.surface).map(([side, values]) => (
            <tr key={side}>
              <th scope="row">{words(side)}</th>
              {["Cp_min", "xc_at_min", "faces_below_30", "length_pct_below_30"].map((name) => (
                <td key={name}><Value of={numberAt(values, name)} /></td>
              ))}
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function Evidence({ artifacts }: { artifacts: Artifact[] }) {
  const [type, setType] = useState("");
  if (artifacts.length === 0) return <Empty>No evidence is recorded for this run.</Empty>;
  const types = [...new Set(artifacts.map((a) => a.artifact_type))].sort();
  const shown = artifacts.filter((a) => !type || a.artifact_type === type);
  const available = artifacts.filter((a) => a.availability === "available").length;
  return (
    <>
      <div className="filter">
        <label>
          Type{" "}
          <select value={type} onChange={(event) => { setType(event.target.value); }}>
            <option value="">All types</option>
            {types.map((t) => <option key={t} value={t}>{words(t)}</option>)}
          </select>
        </label>
        <span>
          {artifacts.length} records: {available} available, {artifacts.length - available} unavailable.
          The API checks a file against its SHA-256 before each download.
        </span>
      </div>
      <Table caption="Evidence" head={["Type", "File", "State", "Size", "SHA-256", "Origin"]}>
        {shown.map((a) => (
          <tr key={a.id}>
            <th scope="row">{words(a.artifact_type)}</th>
            <td className="path">
              {a.availability === "available"
                ? <a href={contentUrl(a.id)} target="_blank" rel="noreferrer">{a.name}</a>
                : a.name}
              {a.unavailable_reason && <small>{a.unavailable_reason}</small>}
            </td>
            <td><Badge tone={a.availability === "available" ? "info" : "neutral"}>{words(a.availability)}</Badge></td>
            <td className="number">{bytes(a.size_bytes)}</td>
            <td><Hash value={a.sha256} /></td>
            <td>{textAt(a.provenance, "origin") ?? textAt(a.provenance, "release") ?? MISSING}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}

function Events({ runId }: { runId: string }) {
  const events = useResource(loadEvents, runId);
  return (
    <Loaded of={events} what="the events">
      {(value) => value.length === 0 ? <Empty>No events are recorded for this run.</Empty> : (
        <Table caption="Run events, oldest first" head={["No.", "Time", "Event", "Detail"]}>
          {value.map((event) => (
            <tr key={event.sequence}>
              <td>{event.sequence}</td>
              <td className="number">{time(event.occurred_at)}</td>
              <th scope="row">{words(event.event_type)}</th>
              <td><Tree value={event.detail} /></td>
            </tr>
          ))}
        </Table>
      )}
    </Loaded>
  );
}

/** Any recorded structure, complete and unedited. */
function Tree({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="missing">{MISSING}</span>;
  if (typeof value !== "object") return <>{typeof value === "string" ? value : JSON.stringify(value)}</>;
  if (Array.isArray(value) && value.every((v) => typeof v !== "object")) return <>{value.join(", ")}</>;
  const entries = entriesAt(value);
  if (entries.length === 0) return <span className="missing">No detail</span>;
  return (
    <Fields>
      {entries.map(([name, inner]) => (
        <Field key={name} label={words(name)}><Tree value={inner} /></Field>
      ))}
    </Fields>
  );
}

function Provenance({ run }: { run: Run }) {
  const missing = at(run.provenance, "not_recorded");
  return (
    <div className="provenance">
      {Array.isArray(missing) && missing.length > 0 && (
        <p className="warn-text">Never recorded for this run: {missing.join(", ")}.</p>
      )}
      <Fields>
        <Field label="Run ID"><code>{run.id}</code></Field>
        <Field label="Origin"><OriginBadge origin={run.origin} /></Field>
        <Field label="Execution ID">{run.execution_id && <code>{run.execution_id}</code>}</Field>
        <Field label="Solver">{`${run.solver_name}, ${run.solver_version}`}</Field>
        <Field label="Solver image">{run.environment_image && <code>{run.environment_image}</code>}</Field>
        <Field label="Input manifest SHA-256">
          {run.input_manifest_sha256 && <code>{run.input_manifest_sha256}</code>}
        </Field>
        <Field label="Started">{run.started_at && time(run.started_at)}</Field>
        <Field label="Ended">{run.completed_at && time(run.completed_at)}</Field>
        <Field label="Added to the database">{time(run.recorded_at)}</Field>
      </Fields>
      <Tree value={run.provenance} />
    </div>
  );
}

function Revisions({ of, current }: { of: Revision[]; current: string | undefined }) {
  if (of.length === 0) return <Empty>This case has no configuration revisions.</Empty>;
  return (
    <Table
      caption="Configuration revisions. A revision is a stored configuration, not an approval."
      head={["Revision", "Origin", "Angle", "Velocity", "Reynolds number", "Cells", "Configuration SHA-256", "Stored"]}
    >
      {of.map((r) => (
        <tr key={r.id} className={r.id === current ? "current" : undefined}>
          <th scope="row">{r.revision_number}{r.id === current && <small>used by this run</small>}</th>
          <td>{words(r.origin)}</td>
          <td><Stated value={r.angle_of_attack_deg} unit="°" /></td>
          <td><Stated value={r.freestream_velocity_m_s} unit="m/s" /></td>
          <td><Stated value={r.reynolds_number} /></td>
          <td><Stated value={r.mesh_cells} /></td>
          <td><Hash value={r.configuration_sha256} /></td>
          <td className="number">{time(r.created_at)}</td>
        </tr>
      ))}
    </Table>
  );
}
