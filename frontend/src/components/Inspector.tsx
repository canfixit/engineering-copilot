// SPDX-License-Identifier: Apache-2.0
import type { ReactNode } from "react";

import type { Assessment, Revision } from "../api/client";
import { entriesAt, exact, numberAt, textAt, vectorAt, words } from "../format";
import type { RunView } from "./App";
import { convergenceTone, Reasons } from "./RunOverview";
import { Badge, Empty, Field, Fields, Hash, Loaded, Panel, Stated } from "./ui";

export function Inspector({ view, revisions }: { view: RunView | undefined; revisions: Revision[] }) {
  const revision = view ? view.revision : revisions.at(-1);
  return (
    <>
      <Panel title="Configuration">
        {revision
          ? <Configuration of={revision} isRun={view !== undefined} />
          : <Empty>{view ? "The run's configuration is not in this case." : "Nothing selected."}</Empty>}
      </Panel>
      <Panel title="Assessment">
        {view
          ? (
            <Loaded of={view.assessment} what="the assessment">
              {(value) => value ? <Summary of={value} /> : <Empty>This run has not been assessed.</Empty>}
            </Loaded>
          )
          : <Empty>Select a run.</Empty>}
      </Panel>
      <Panel title="Engineering warnings" anchor="warnings">
        {view
          ? (
            <Loaded of={view.assessment} what="the warnings">
              {(value) => value
                ? <Warnings of={value.warnings} />
                : <Empty>Warnings come with an assessment, and this run has none.</Empty>}
            </Loaded>
          )
          : <Empty>Select a run.</Empty>}
      </Panel>
    </>
  );
}

function Configuration({ of, isRun }: { of: Revision; isRun: boolean }) {
  const { configuration } = of;
  const assumptions = entriesAt(configuration, "assumptions");
  return (
    <>
      <p className="lead">
        Revision {of.revision_number}{isRun ? ", used by this run" : ", the latest of this case"}
      </p>
      <Fields>
        <Field label="Angle of attack"><Stated value={of.angle_of_attack_deg} unit="°" /></Field>
        <Field label="Freestream velocity"><Stated value={of.freestream_velocity_m_s} unit="m/s" /></Field>
        <Field label="Reynolds number"><Stated value={of.reynolds_number} /></Field>
        <Field label="Density"><Stated value={of.density_kg_m3} unit="kg/m³" /></Field>
        <Field label="Kinematic viscosity"><Stated value={of.kinematic_viscosity_m2_s} unit="m²/s" /></Field>
        <Field label="Chord"><Stated value={of.chord_m} unit="m" /></Field>
        <Field label="Span"><Stated value={of.span_m} unit="m" /></Field>
        <Field label="Reference area"><Stated value={of.reference_area_m2} unit="m²" /></Field>
        <Field label="Lift axis">{vectorAt(configuration, "derived", "lift_direction")}</Field>
        <Field label="Drag axis">{vectorAt(configuration, "derived", "drag_direction")}</Field>
        <Field label="Mesh">
          <Stated value={of.mesh_cells} unit="cells" />
          {textAt(configuration, "mesh", "variant") && `, ${textAt(configuration, "mesh", "variant") ?? ""}`}
        </Field>
        <Field label="Turbulence model">{textAt(configuration, "solver", "turbulence_model")}</Field>
        <Field label="Algorithm">{textAt(configuration, "solver", "algorithm")}</Field>
        <Field label="Configuration SHA-256"><Hash value={of.configuration_sha256} /></Field>
      </Fields>
      <details>
        <summary>Boundary conditions and assumptions</summary>
        <Fields>
          {entriesAt(configuration, "boundary_conditions").map(([name, value]) => (
            <Field key={name} label={name}>{String(value)}</Field>
          ))}
          {entriesAt(configuration, "conventions").map(([name, value]) => (
            <Field key={name} label={words(name)}>{String(value)}</Field>
          ))}
        </Fields>
        <ul>{assumptions.map(([key, value]) => <li key={key}>{String(value)}</li>)}</ul>
      </details>
    </>
  );
}

function Summary({ of }: { of: Assessment }) {
  const window = numberAt(of.criteria, "window");
  const iterations = numberAt(of.criteria, "iterations");
  const agrees = of.pressure_integration?.agrees;
  return (
    <>
      <Fields>
        <Field label="Numerical convergence">
          <Badge tone={convergenceTone(of.numerical_convergence)}>{words(of.numerical_convergence)}</Badge>
        </Field>
        <Field label="Physical validation">
          <Badge tone="warn">{words(of.physical_validation_status)}</Badge>
        </Field>
        <Field label="Criteria met from">
          {of.stable_from_iteration === null ? null : `Iteration ${exact(of.stable_from_iteration)}`}
        </Field>
        <Field label="Window">
          {window === null || iterations === null ? null : `Last ${exact(window)} of ${exact(iterations)} iterations`}
        </Field>
        <Field label="Pressure force check">
          {typeof agrees === "boolean" ? (agrees ? "Agrees" : "Does not agree") : null}
        </Field>
        <Field label="Method version">{of.method_version}</Field>
      </Fields>
      <Reasons of={of} />
    </>
  );
}

/** One recorded warning, complete. `children` can say what it applies to. */
export function Warning({ of, children }: { of: unknown; children?: ReactNode }) {
  return (
    <li>
      <p>{textAt(of, "message") ?? JSON.stringify(of)}</p>
      {entriesAt(of, "values").length > 0 && (
        <Fields>
          {entriesAt(of, "values").map(([name, value]) => (
            <Field key={name} label={name}>
              {typeof value === "number" ? <Stated value={value} /> : String(value)}
            </Field>
          ))}
        </Fields>
      )}
      {textAt(of, "code") && <p className="code">{textAt(of, "code")}</p>}
      {children}
    </li>
  );
}

function Warnings({ of }: { of: unknown[] }) {
  if (of.length === 0) return <Empty>The assessment recorded no warnings.</Empty>;
  return (
    <ul className="warnings">
      {of.map((warning, i) => <Warning key={i} of={warning} />)}
    </ul>
  );
}
