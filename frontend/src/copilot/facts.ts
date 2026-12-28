// SPDX-License-Identifier: Apache-2.0
// What the assistant may say about the records that are shown: values of the API with the place they
// come from, or why there are none. Labels are fixed here, and nothing is calculated.
//
// Pure, and for the page only. No provider and no interpreter ever gets a record or a fact.
import type { Artifact, Assessment, Comparison, Revision, Run } from "../api/client";
import { at, exact, MISSING, words } from "../format";
import { isId, isObject, isSha256, isText } from "../shape";
import type { Understood } from "../template";
import type { Topic } from "./contract";

type Role = "reference" | "other";
export type Source = {
  /** The field in the API's answer. */
  path: string;
  runId?: string;
  configurationSha256?: string;
  template?: { id: string; version: string; definitionSha256: string };
  pair?: { reference: string; other: string; role?: Role };
  assessmentId?: string;
  methodVersion?: string;
  artifactId?: string;
  sha256?: string;
};
export type Fact = { label: string; value: string | number; unit?: string; source: Source };
/** The category is fixed, because the API's own text can hold values of a run. */
export type WithheldReason = { category: string; source: Source };
export type Projection =
  | { state: "available"; facts: readonly Fact[] }
  | { state: "withheld"; reasons: readonly WithheldReason[] }
  | { state: "unavailable"; reason: string };
export type Views = Readonly<Record<Topic, () => Projection>>;

/** Undefined is what could not be read. An assessment that does not exist is null. */
export type RunRecords = {
  run: Run;
  revision: Revision | undefined;
  assessment: Assessment | null | undefined;
  artifacts: Artifact[] | undefined;
};

const DAMAGED = "The records are incomplete or contradict each other, so nothing is said about them.";
class Unusable extends Error {}
function need(holds: boolean, reason = DAMAGED): asserts holds {
  if (!holds) throw new Unusable(reason);
}
/** A record that is not in its form gives a reason, and never a part of an answer. */
const safely = (current: boolean, project: () => Projection) => (): Projection => {
  try {
    need(current, "The records are being read again. Ask once they are here.");
    return project();
  } catch (error) {
    return { state: "unavailable", reason: error instanceof Unusable ? error.message : DAMAGED };
  }
};
const never = (reason: string) => (): Projection => ({ state: "unavailable", reason });

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const oneOf = (value: unknown, ...known: string[]) => isText(value) && known.includes(value);
const STATE = /(?:origin|status|numerical_convergence)$/;

/** A "?" after the path marks what can be missing. Anything else that is missing is damage. */
type Row = [label: string, path: string, unit?: string];
function quote(record: unknown, root: string, source: Omit<Source, "path">, rows: Row[]): Fact[] {
  return rows.map(([label, marked, unit]) => {
    const path = marked.replace("?", "");
    const found = at(record, ...path.replaceAll(/\[(\d+)\]/g, ".$1").split("."));
    let value: string | number;
    if (marked !== path && (found === null || found === undefined)) value = MISSING;
    else if (isNumber(found)) value = found;
    else if (typeof found === "boolean") value = found ? "Yes" : "No";
    else if (Array.isArray(found) && found.length === 3 && found.every(isNumber)) value = `(${found.map(exact).join(", ")})`;
    else {
      need(isText(found) && found.trim() !== "");
      value = STATE.test(path) ? words(found) : found;
    }
    return { label, value, ...(unit !== undefined && isNumber(value) && { unit }), source: { ...source, path: `${root}${path}` } };
  });
}

const AXES: Row[] = [
  ["Chord", "chord_m", "m"], ["Reference area", "reference_area_m2", "m²"],
  ["Lift axis", "configuration.derived.lift_direction"], ["Drag axis", "configuration.derived.drag_direction"],
];
const CONFIGURATION: Row[] = [
  ["Angle of attack", "angle_of_attack_deg", "°"], ["Freestream velocity", "freestream_velocity_m_s", "m/s"],
  ["Reynolds number", "reynolds_number"], ["Density", "density_kg_m3", "kg/m³"],
  ["Kinematic viscosity", "kinematic_viscosity_m2_s", "m²/s"], ["Span", "span_m", "m"], ...AXES,
  ["Mesh", "configuration.mesh.variant"], ["Mesh cells", "mesh_cells"],
  ["Turbulence model", "configuration.solver.turbulence_model"],
];

/** The run with its own configuration. */
function checkedRun({ run, revision }: RunRecords): { revision: Revision; source: { runId: string; configurationSha256: string } } {
  need(isId(run.id) && oneOf(run.origin, "archived", "executed", "synthetic") &&
    oneOf(run.status, "QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED", "INTERRUPTED"));
  need(run.status !== "COMPLETED" || (run.exit_code === 0 && run.failure === null));
  need(revision !== undefined && revision.id === run.revision_id && isSha256(revision.configuration_sha256),
    "The configuration of this run is not in its case.");
  return { revision, source: { runId: run.id, configurationSha256: revision.configuration_sha256 } };
}

function runFacts(of: RunRecords): Projection {
  const { revision, source } = checkedRun(of);
  const { run } = of;
  return {
    state: "available",
    facts: [
      ...quote(run, "run.", source, [
        [run.origin === "synthetic" ? "Origin, which is test data and not CFD" : "Origin", "origin"],
        ["Execution", "status"], ["Solver exit code", "exit_code?"],
        ...(run.failure === null ? [] : [["Recorded failure", "failure"] satisfies Row]),
        ["Solver", "solver_name"], ["Solver version", "solver_version"],
        ...(run.execution_id === null ? [] : [["Execution ID", "execution_id"] satisfies Row]),
      ]),
      ...quote(revision, "revision.", source, CONFIGURATION),
    ],
  };
}

/** Why lift, drag, pressure and y+ are not said, and where that is recorded. */
function notShown({ run }: RunRecords, { numerical_convergence }: Assessment): [path: string, why: string] | null {
  if (run.origin === "synthetic") return ["run.origin", "This is synthetic test data, not CFD."];
  if (run.status !== "COMPLETED") return ["run.status", "The execution did not complete."];
  if (numerical_convergence !== "converged") return ["assessment.numerical_convergence", "Numerical convergence is not shown."];
  return null;
}
const WINDOW = ["p", "Ux", "Uy", "k", "omega", "Cl", "Cd"];
const PRESSURE: Row[] = [
  ["Pressure force agrees with an independent integration", "pressure_integration.agrees?"],
  ...["upper", "lower"].flatMap((side): Row[] => [
    [`Lowest Cp, ${side} surface`, `surface.${side}.Cp_min?`], [`Its place, x/c, ${side} surface`, `surface.${side}.xc_at_min?`],
    [`Wall faces counted as low in y+ (faces_below_30), ${side} surface`, `surface.${side}.faces_below_30?`],
  ]),
  ["Wall y+, lowest", "yplus_min?"], ["Wall y+, mean", "yplus_mean?"], ["Wall y+, highest", "yplus_max?"],
];
const MOMENT: Row[] = [
  ["Pitching moment, CmPitch", "openfoam.CmPitch"], ["Moment axis", "openfoam.axis"], ["Moment centre", "centre"],
  ["Moment sign", "convention"],
];
/** The names of values in a warning, by its place among the warnings. */
const WARNED: [string, string][] = [["cp_min", "lowest Cp"], ["x_over_c", "its place, x/c"], ["yplus", "y+ there"]];

function assessmentFacts(of: RunRecords): Projection {
  const { revision, source: ofRun } = checkedRun(of);
  const { assessment, run } = of;
  need(assessment !== undefined, "The assessment could not be read.");
  need(assessment !== null, "This run has not been assessed.");
  const { id, run_id, method_version, numerical_convergence: convergence, cl, cd, pitching_moment: moment, warnings, reasons } = assessment;
  const converged = convergence === "converged";
  need(isId(id) && run_id === run.id && Array.isArray(warnings) && Array.isArray(reasons) &&
    oneOf(convergence, "converged", "not_converged", "not_assessable") && oneOf(assessment.physical_validation_status, "not_validated"));
  need(converged
    ? run.status === "COMPLETED" && isNumber(cl) && isNumber(cd) && assessment.stable_from_iteration !== null && isObject(assessment.final_window)
    : convergence !== "not_assessable" || (cl === null && cd === null));
  const source = { ...ofRun, assessmentId: id, methodVersion: method_version };
  const own = (rows: Row[]) => quote(assessment, "assessment.", source, rows);
  const hidden = notShown(of, assessment);
  // Without its axis, centre and sign a moment says nothing.
  const hasMoment = isObject(moment) && MOMENT.every(([, path]) => at(moment, ...path.split(".")) != null);
  return {
    state: "available",
    facts: [
      ...own([
        ["Numerical convergence", "numerical_convergence"], ["Physical validation, a separate statement", "physical_validation_status"],
        ["Criteria met from iteration", "stable_from_iteration?"], ["Final window, iterations", "criteria.window"],
        ...(isObject(assessment.final_window) ? WINDOW.flatMap((name): Row[] => {
          const what = name.startsWith("C") ? `${name}, change from peak to peak` : `Highest residual of ${name}`;
          return [[`${what} in the final window`, `final_window.${name}?`], [`Its limit, ${name}`, `criteria.limits.${name}`]];
        }) : []),
        ...reasons.map((_, i): Row => ["Recorded reason", `reasons[${i}]`]),
      ]),
      ...(hidden
        ? [{ label: "Lift, drag, moment, pressure and y+", value: `Not given. ${hidden[1]}`, source: { ...source, path: hidden[0] } }]
        : [
          ...own([["Lift coefficient, Cl", "cl"], ["Drag coefficient, Cd", "cd"]]),
          ...quote(revision, "revision.", source, CONFIGURATION),
          ...(hasMoment ? quote(moment, "assessment.pitching_moment.", source, MOMENT) : []),
          ...own(PRESSURE),
        ]),
      ...warnings.flatMap((warning, i) => {
        const message = at(warning, "message");
        // The text of a warning can hold values of the run.
        if (hidden && isText(message) && /\d/.test(message))
          return [{ label: "Limitation", value: "One with values of this run, under Engineering warnings.", source: { ...source, path: `assessment.warnings[${i}].message` } }];
        return own([["Limitation", `warnings[${i}].message`], ...(hidden ? [] : WARNED).flatMap(([name, what]): Row[] =>
          at(warning, "values", name) === undefined ? [] : [[`Limitation, ${what}`, `warnings[${i}].values.${name}`]])]);
      }),
    ],
  };
}

function evidenceFacts(of: RunRecords): Projection {
  const { source } = checkedRun(of);
  need(of.artifacts !== undefined, "The list of evidence could not be read.");
  need(of.artifacts.length > 0, "No evidence is recorded for this run.");
  return {
    state: "available",
    facts: of.artifacts.map((artifact, i) => {
      const { id, run_id, sha256, name, artifact_type, availability, unavailable_reason, assessment_id } = artifact;
      need(isId(id) && run_id === of.run.id && isText(name) && isText(artifact_type) &&
        (sha256 === null || isSha256(sha256)) && oneOf(availability, "available", "unavailable"));
      return {
        label: words(artifact_type),
        value: [`${name}. ${words(availability)}.`, unavailable_reason, sha256 === null ? "No hash is recorded." : null].filter(Boolean).join(" "),
        source: {
          ...source, path: `artifacts[${i}]`, artifactId: id,
          ...(sha256 !== null && { sha256 }), ...(assessment_id !== null && { assessmentId: assessment_id }),
        },
      };
    }),
  };
}

const NAME = "[a-z][a-z_]*"; // No digit, so no value.
/** What the reasons of backend/app/domain/comparison.py say about one run, without their details. */
const REASONS: [RegExp, string][] = [
  [/^the result is synthetic test data, not CFD$/, "synthetic_test_data"],
  [/^execution status is /, "execution_not_completed"], [/^solver exit code is /, "solver_exit_code_not_zero"],
  [/^no assessment is recorded$/, "not_assessed"], [/^force coefficients are incomplete$/, "coefficients_incomplete"],
  [/^numerical convergence is not_converged /, "not_converged"], [/^numerical convergence is not_assessable /, "not_assessable"],
  [new RegExp(`^(required evidence is unavailable): (${NAME})$`), "required_evidence_unavailable"],
  [/^Evidence [a-z]/, "evidence_not_readable"],
];
const CHECK = new RegExp(`^Runs are not comparable: (${NAME}) failed(?: \\([^]*\\))?$`);

function comparisonFacts(sides: Record<Role, RunRecords>, answer: Comparison): Projection {
  const pair = { reference: sides.reference.run.id, other: sides.other.run.id };
  const { status, runs, reasons, compatibility, differences, warnings } = answer;
  need(runs.length === 2 && pair.reference !== pair.other && compatibility.length > 0 && reasons.every(isText));
  const both = (["reference", "other"] as const).map((role, i) => {
    const [side, found] = [sides[role], runs[i]];
    const { revision, source } = checkedRun(side);
    need(found?.role === role && found.run_id === side.run.id && found.revision_id === revision.id &&
      found.configuration_sha256 === revision.configuration_sha256 && found.origin === side.run.origin && found.execution_status === side.run.status);
    return { role, found, revision, source: { ...source, pair: { ...pair, role } } };
  });
  if (status === "withheld") {
    need(differences === null && reasons.length > 0 && runs.every(({ cl, cd }) => cl === null && cd === null));
    return {
      state: "withheld",
      reasons: [
        ...reasons.map((reason, i): WithheldReason => {
          const path = `reasons[${i}]`;
          const check = CHECK.exec(reason)?.[1];
          if (check !== undefined) return { category: `check_failed: ${check}`, source: { path, pair } };
          for (const { role, found, source } of both) {
            const start = `${role} run ${found.archive_reference ?? found.run_id}: `;
            if (!reason.startsWith(start)) continue;
            for (const [pattern, category] of REASONS) {
              const [match, , kind] = pattern.exec(reason.slice(start.length)) ?? [];
              if (match !== undefined) return { category: kind === undefined ? category : `${category}: ${kind}`, source: { ...source, path } };
            }
            return { category: "other_reason", source: { ...source, path } };
          }
          return { category: "other_reason", source: { path, pair } };
        }),
        ...compatibility.flatMap(({ check, passed }, i) => passed ? [] :
          [{ category: new RegExp(`^${NAME}$`).test(check) ? `check_failed: ${check}` : "other_reason", source: { path: `compatibility[${i}]`, pair } }]),
      ],
    };
  }
  need(oneOf(status, "compared") && reasons.length === 0 && differences !== null && compatibility.every(({ passed }) => passed));
  need(runs.every((run) => run.origin !== "synthetic" && run.execution_status === "COMPLETED" &&
    run.numerical_convergence === "converged" && run.evidence.length > 0));
  const changes = (["cl", "cd"] as const).flatMap((key) => {
    const { reference, other, absolute_difference: change, relative_difference: ratio, relative_difference_note: note } = differences[key];
    const name = key === "cl" ? "Cl" : "Cd";
    need(isNumber(reference) && isNumber(other) && isNumber(change) && reference === runs[0]?.[key] && other === runs[1]?.[key]);
    // The sign has to be that of the other run minus the reference.
    need(change === 0 ? other === reference : change > 0 === other > reference);
    need(ratio === null ? isText(note) && note.trim() !== "" : isNumber(ratio) && Math.sign(ratio) === Math.sign(change) && note === null);
    const of = (role: Role) => quote(answer, "", both[role === "other" ? 1 : 0]?.source ?? { pair }, [[`${name}, ${role} run`, `differences.${key}.${role}`]]);
    return [...of("reference"), ...of("other"), ...quote(answer, "", { pair }, [
      [`${name}, other run minus reference run`, `differences.${key}.absolute_difference`],
      [`${name}, that difference as a fraction of the reference`, `differences.${key}.relative_difference${ratio === null ? "_note" : ""}`],
    ])];
  });
  return {
    state: "available",
    facts: [
      ...changes,
      ...both.flatMap(({ role, revision, source }, i) => {
        const of = (rows: Row[]) => rows.map(([label, path, unit]): Row => [`${label}, ${role} run`, path, unit]);
        return [
          ...quote(runs[i], `runs[${i}].`, source, of([
            ["Origin", "origin"], ["Execution", "execution_status"], ["Numerical convergence", "numerical_convergence"],
            ["Physical validation", "physical_validation_status"], ["Angle of attack", "angle_of_attack_deg", "°"], ["Reynolds number", "reynolds_number"],
          ])),
          ...quote(revision, "revision.", source, of(AXES)),
        ];
      }),
      ...warnings.flatMap(({ run_ids }, i) => {
        const roles = both.filter(({ found }) => run_ids.includes(found.run_id)).map(({ role }) => role);
        need(roles.length > 0 && roles.length === run_ids.length);
        return quote(answer, "", { pair }, [[`Limitation, ${roles.join(" and ")} run`, `warnings[${i}].warning.message`]]);
      }),
    ],
  };
}

const ONE_RUN = "Two runs are shown. Inspect one of them to ask about it alone.";
const NO_TEMPLATE = "The template is not shown here. Review & Execute shows it with the form for a new proposal.";

/** For one run. It cannot say anything about a pair. */
export function runViews({ current, ...of }: RunRecords & { current: boolean }): Views {
  return {
    template: never(NO_TEMPLATE),
    run: safely(current, () => runFacts(of)),
    assessment: safely(current, () => assessmentFacts(of)),
    evidence: safely(current, () => evidenceFacts(of)),
    comparison: never("One run is shown. Choose two in Compare, where the API decides whether they can be compared."),
  };
}

/** For two runs in order, and the API's answer about exactly these. It says nothing about one alone. */
export function pairViews({ current, answer, ...sides }: Record<Role, RunRecords> & { current: boolean; answer: Comparison | undefined }): Views {
  return {
    template: never(NO_TEMPLATE), run: never(ONE_RUN), assessment: never(ONE_RUN), evidence: never(ONE_RUN),
    comparison: safely(current, () => {
      need(answer !== undefined, "There is no answer of the API about these two runs.");
      return comparisonFacts(sides, answer);
    }),
  };
}

/** For the form of a new proposal, where no run is shown. */
export function templateViews({ template: { id, version, definition_sha256 }, choices }: Understood, current: boolean): Views {
  const none = never("No run is shown here. Inspect and Compare show what was recorded.");
  const source = { template: { id, version, definitionSha256: definition_sha256 } };
  return {
    run: none, assessment: none, evidence: none, comparison: none,
    template: safely(current, () => ({
      state: "available",
      facts: choices.flatMap(({ name, label, unit, supported, fallback }) => {
        const of = (what: string, path: string, value: string | number): Fact =>
          ({ label: `${label}, ${what}`, value, ...(unit !== undefined && { unit }), source: { ...source, path: `parameters.${name}.${path}` } });
        return [
          ...supported.map((value, i) => of("a supported value", `supported[${i}]`, value)),
          ...(fallback === undefined ? [] : [of("the API's default", "default", fallback)]),
        ];
      }),
    })),
  };
}
