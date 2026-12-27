// SPDX-License-Identifier: Apache-2.0
// The plan of one attempt: every fact that an authorisation covers, with complete hashes.
import type { ReactNode } from "react";

import type { Execution, Plan, Proposal } from "../api/client";
import { at, entriesAt, numberAt, textAt, words } from "../format";
import { planOf, type ReviewedPlan } from "../plan";
import type { Resource } from "../useResource";
import { Empty, Field, Fields, Loaded, Stated, Table, Value } from "./ui";

/** `children` gets the hash of the plan in view, and is shown only below a complete review. */
export function PlanReview({ of, proposal, plan, children }: {
  of: Execution;
  proposal: Proposal;
  plan: Resource<Plan | null>;
  children: (digest: string) => ReactNode;
}) {
  return (
    <section aria-label="Plan">
      <h3>Plan</h3>
      <Loaded of={plan} what="the plan">
        {(value) => {
          if (value === null) return of.plan_sha256 === null
            ? (
              <Empty>
                {of.status === "PREPARING" ? "There is no plan yet. The worker writes it once the mesh is ready." : "No plan was made for this attempt."}
              </Empty>
            )
            : <p className="withheld">The API does not give the plan that this attempt has. Nothing can be decided about it here.</p>;
          const found = planOf(value, of, proposal);
          if ("problem" in found)
            return <p className="withheld">The plan is not shown, and cannot be decided about here. {found.problem}</p>;
          return <><Complete of={of} reviewed={found} />{children(found.digest)}</>;
        }}
      </Loaded>
    </section>
  );
}

function Complete({ of, reviewed: { digest, document, inputs, mesh } }: { of: Execution; reviewed: ReviewedPlan }) {
  const text = (...path: string[]) => textAt(document, ...path);
  const code = (...path: string[]) => <code>{text(...path)}</code>;
  const number = (name: string, unit?: string) =>
    <Stated value={numberAt(document, "configuration", name) ?? NaN} {...(unit && { unit })} />;
  const list = (...path: string[]) => (at(document, ...path) as string[]).join(" ");
  const modified = numberAt(document, "code", "modified_files") ?? 0;
  return (
    <>
      {of.result_origin === "synthetic"
        ? <div className="synthetic-notice" role="note">{text("result_statement")}</div>
        : <p>{text("result_statement")}</p>}
      {modified > 0 && (
        <p className="withheld">
          The plan was made from a checkout with {modified} {modified === 1 ? "file" : "files"} that differed from the commit.
          The code hash covers what was really there, and the commit does not.
        </p>
      )}
      <Fields>
        <Field label="Plan SHA-256"><code>{digest}</code></Field>
        <Field label="Execution ID">{code("execution_id")}</Field>
      </Fields>
      <div className="sides">
        <div>
          <h4>Configuration</h4>
          <Fields>
            <Field label="Project and case">{text("project", "name")}, {text("case", "name")}</Field>
            <Field label="Revision"><Stated value={numberAt(document, "configuration", "revision_number") ?? NaN} /></Field>
            <Field label="Configuration SHA-256">{code("configuration", "sha256")}</Field>
            <Field label="Configuration approved by">{text("configuration", "approved_by")} (unauthenticated)</Field>
            <Field label="Angle of attack">{number("angle_of_attack_deg", "°")}</Field>
            <Field label="Freestream velocity">{number("freestream_velocity_m_s", "m/s")}</Field>
            <Field label="Reynolds number">{number("reynolds_number")}</Field>
            <Field label="Iterations">{number("iterations")}</Field>
          </Fields>
          <h4>Solver and image</h4>
          <Fields>
            <Field label="Solver">{text("solver", "name")}, {text("solver", "version")}</Field>
            <Field label="Package">{text("solver", "package")}</Field>
            <Field label="Solver file">{code("solver", "binary", "path")}</Field>
            <Field label="Solver file SHA-256">{code("solver", "binary", "sha256")}</Field>
            <Field label="Matches its package">{at(document, "solver", "binary", "matches_package") === true ? "Yes" : "No"}</Field>
            <Field label="Image">{code("image")}</Field>
          </Fields>
        </div>
        <div>
          <h4>Mesh</h4>
          <Fields>
            <Field label="Mesh SHA-256">{code("mesh", "sha256")}</Field>
            {entriesAt(document, "mesh", "quality").map(([name, value]) => {
              const isAngle = name.endsWith("_deg");
              return (
                <Field key={name} label={words(isAngle ? name.slice(0, -"_deg".length) : name)}>
                  {typeof value === "number" ? <Value of={value} {...(isAngle && { unit: "°" })} />
                    : typeof value === "boolean" ? (value ? "Yes" : "No") : value === null ? null : typeof value === "string" ? value : JSON.stringify(value)}
                </Field>
              );
            })}
          </Fields>
          <h4>Commands and limits</h4>
          <p className="hint">For the record. The worker runs these after its checks. Nobody types them.</p>
          <Fields>
            <Field label="Launcher">{code("command", "launcher")}</Field>
            <Field label="In the container"><code>{list("command", "container")}</code></Field>
            <Field label="Solver command"><code>{list("command", "solver")}</code></Field>
            <Field label="Limits">{code("command", "limits")}</Field>
          </Fields>
        </div>
      </div>
      <h4>Inputs and code</h4>
      <Fields>
        <Field label="Input manifest SHA-256">{code("inputs", "manifest_sha256")}</Field>
        <Field label="Code SHA-256">{code("code", "sha256")}</Field>
        <Field label="The code hash covers">{(at(document, "code", "covers") as string[]).join(", ")}</Field>
        <Field label="Git commit">{code("code", "git_commit")}</Field>
        <Field label="Modified files">{modified}</Field>
        <Field label="Application image">{code("code", "application_image")}</Field>
      </Fields>
      <p className="hint">The commit, the number of modified files and the application image are a record. A launch does not compare them.</p>
      <Files caption="SHA-256 of each input file" of={inputs} summary={`${inputs.length} input files, each with the hash of the approved configuration`} />
      <Files caption="SHA-256 of each mesh file" of={mesh} summary={`${mesh.length} mesh files`} />
      <p className="local"><strong>Still required.</strong> {text("still_required")}</p>
    </>
  );
}

function Files({ caption, summary, of }: { caption: string; summary: string; of: [string, string][] }) {
  return (
    <details>
      <summary>{summary}</summary>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${caption}, scrollable`}>
        <Table caption={caption} head={["File", "SHA-256"]}>
          {of.map(([path, hash]) => <tr key={path}><th scope="row">{path}</th><td><code>{hash}</code></td></tr>)}
        </Table>
      </div>
    </details>
  );
}
