// SPDX-License-Identifier: Apache-2.0
// What the assistant may say about the records that are shown: values of the API with the place they
// come from, or why there are none. Labels are fixed here, and nothing is calculated.
//
// Pure, and for the page only. No provider and no interpreter ever gets a record or a fact.
import type { Artifact, Assessment, Comparison, Revision, Run } from "../api/client";
import { at, entriesAt, exact, MISSING, words } from "../format";
import { type Check, exactly, isId, isObject, isSha256, isText, orNull, same, shaped } from "../shape";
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
  /** The case that is shown, which a run itself does not name. */
  caseId: string | null;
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
const isStated: Check = (value) => isText(value) && value.trim() !== "";
const isCount: Check = (value) => Number.isSafeInteger(value) && (value as number) > 0;
const isBoolean: Check = (value) => typeof value === "boolean";
const isVector: Check = (value) => Array.isArray(value) && value.length === 3 && value.every(isNumber);
const isDirection: Check = (value) => isVector(value) && (value as number[]).some((part) => part !== 0);
const oneOf = (...known: string[]): Check => (value) => isText(value) && known.includes(value);
const all = (names: readonly string[], check: Check) => shaped(Object.fromEntries(names.map((name) => [name, check])));
const optional = (check: Check): Check => (value) => value === null || value === undefined || check(value);
const isUnique = (values: unknown[]) => new Set(values).size === values.length;
/** The same texts, in any order. */
const sameTexts = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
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

const isRun = shaped({
  id: isId, revision_id: isId, origin: oneOf("archived", "executed", "synthetic"), execution_id: orNull(isId),
  archive_reference: orNull(isStated), status: oneOf("QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED", "INTERRUPTED"),
  exit_code: orNull(Number.isSafeInteger), failure: orNull(isStated), solver_name: isStated, solver_version: isStated,
});
/** What a revision states twice, in a column and in its configuration, with the unit of both. */
const REPEATED: [column: keyof Revision, path: string, unit?: string][] = [
  ["angle_of_attack_deg", "physical.angle_of_attack", "deg"], ["freestream_velocity_m_s", "physical.freestream_velocity", "m/s"],
  ["density_kg_m3", "physical.density", "kg/m^3"], ["kinematic_viscosity_m2_s", "physical.kinematic_viscosity", "m^2/s"],
  ["chord_m", "physical.chord", "m"], ["span_m", "physical.span", "m"], ["reference_area_m2", "derived.reference_area"],
  ["reynolds_number", "derived.reynolds_number"], ["mesh_cells", "mesh.cells"],
];
const isRevision: Check = (value) => shaped({
  id: isId, revision_number: isCount, configuration_sha256: isSha256, configuration: shaped({
    template: isObject, boundary_conditions: isObject,
    derived: all(["lift_direction", "drag_direction"], isDirection), mesh: shaped({ variant: isStated }),
    solver: shaped({ turbulence_model: isStated }),
  }),
})(value) && REPEATED.every(([column, path, unit]) => {
  const [stated, own] = [at(value, column), at(value, "configuration", ...path.split("."))];
  return isNumber(stated) && (unit === undefined ? own === stated : at(own, "value") === stated && at(own, "unit") === unit);
});

/** The run with its own configuration, both of the case that is shown. */
function checkedRun({ caseId, run, revision }: RunRecords): { revision: Revision; source: { runId: string; configurationSha256: string } } {
  need(isId(caseId) && isRun(run) && (run.origin === "archived") === (run.execution_id === null));
  need(run.status !== "COMPLETED" || (run.exit_code === 0 && run.failure === null));
  need(revision !== undefined && revision.id === run.revision_id && revision.case_id === caseId,
    "The configuration of this run is not in its case.");
  need(isRevision(revision));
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
/** What this sign says about the rest, in backend/app/adapters/assessments.py. Of another sign nothing is known. */
const SIGN = {
  convention: "OpenFOAM v1912 reports CmPitch about -Z, positive nose up. Cm_z is about +Z, positive nose down. Both use the quarter chord.",
  states: [["openfoam.axis", [0, 0, -1]], ["independent.axis", [0, 0, 1]], ["centre", [0.25, 0, 0]]] as [path: string, value: number[]][],
};
/** All that a moment has to state before it is said. */
const COMPLETE = [...MOMENT.map(([, path]) => path), "angle", "agrees", "independent.axis", "independent.Cm_z_pressure"];
const inMoment = (moment: unknown, path: string) => at(moment, ...path.split("."));
/** The names of values in a warning, by its place among the warnings. */
const WARNED: [string, string][] = [["cp_min", "lowest Cp"], ["x_over_c", "its place, x/c"], ["yplus", "y+ there"]];

const COEFFICIENTS = ["Cl", "Cd"];
/** It says that it agrees if, and only if, each difference that it states is below the tolerance that it states. */
const isPressure: Check = (value) => shaped({
  agrees: isBoolean, tolerance: isNumber, independent: all(COEFFICIENTS, isNumber),
  absolute_difference: all(COEFFICIENTS, (one) => isNumber(one) && one >= 0),
})(value) && at(value, "agrees") === COEFFICIENTS.every((name) =>
  Number(at(value, "absolute_difference", name)) < Number(at(value, "tolerance")));

const isWarning = shaped({ message: isStated, values: optional(all(WARNED.map(([name]) => name), isNumber)) });
const isAssessment = shaped({
  id: isId, run_id: isId, method_version: isStated, physical_validation_status: exactly("not_validated"),
  numerical_convergence: oneOf("converged", "not_converged", "not_assessable"),
  reasons: (value) => Array.isArray(value) && value.every(isStated),
  warnings: (value) => Array.isArray(value) && value.every(isWarning),
  criteria: shaped({ window: isCount, limits: all(WINDOW, isNumber) }),
  stable_from_iteration: orNull(isCount), final_window: orNull(all(WINDOW, isNumber)),
  ...Object.fromEntries(["cl", "cd", "yplus_min", "yplus_mean", "yplus_max"].map((name) => [name, orNull(isNumber)])),
  pressure_integration: orNull(isPressure),
  surface: orNull(all(["upper", "lower"], all(["Cp_min", "xc_at_min", "faces_below_30"], isNumber))),
  // A part that is missing is left out below, with all of the moment. A part in another form is damage.
  pitching_moment: orNull(shaped({
    angle: optional(isNumber), centre: optional(isVector), convention: optional(isStated), agrees: optional(isBoolean),
    openfoam: optional(shaped({ CmPitch: optional(isNumber), axis: optional(isDirection) })),
    independent: optional(shaped({ Cm_z_pressure: optional(isNumber), axis: optional(isDirection) })),
  })),
});

/** The run's own assessment, or null if it was never assessed. */
function checkedAssessment({ run, revision, assessment }: RunRecords): Assessment | null {
  need(assessment !== undefined, "The assessment could not be read, or is still being read.");
  if (assessment === null) return null;
  need(isAssessment(assessment) && assessment.run_id === run.id);
  const { numerical_convergence: convergence, cl, cd, pitching_moment } = assessment;
  need(convergence === "converged"
    ? run.status === "COMPLETED" && cl !== null && cd !== null && assessment.stable_from_iteration !== null && assessment.final_window !== null
    : convergence !== "not_assessable" || (cl === null && cd === null));
  // What a moment states is about the angle of this run, agrees with the independent one and fits its sign.
  const fits = (path: string, value: unknown) => same(inMoment(pitching_moment, path) ?? value, value);
  need(fits("angle", revision?.angle_of_attack_deg) && fits("agrees", true));
  need(at(pitching_moment, "convention") !== SIGN.convention || SIGN.states.every(([path, value]) => fits(path, value)));
  return assessment;
}

function assessmentFacts(of: RunRecords): Projection {
  const { revision, source: ofRun } = checkedRun(of);
  const assessment = checkedAssessment(of);
  need(assessment !== null, "This run has not been assessed.");
  const { id, method_version, pitching_moment: moment, warnings, reasons } = assessment;
  const source = { ...ofRun, assessmentId: id, methodVersion: method_version };
  const own = (rows: Row[]) => quote(assessment, "assessment.", source, rows);
  const hidden = notShown(of, assessment);
  const hasMoment = COMPLETE.every((path) => inMoment(moment, path) != null) && at(moment, "convention") === SIGN.convention;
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

const isArtifact = shaped({
  id: isId, name: isStated, artifact_type: isStated, availability: oneOf("available", "unavailable"),
  sha256: orNull(isSha256), unavailable_reason: orNull(isStated), assessment_id: orNull(isId),
});

/** The run's own files, and of no other assessment than its own. */
function checkedArtifacts(of: RunRecords): Artifact[] {
  const { run, artifacts } = of;
  need(artifacts !== undefined, "The list of evidence could not be read, or is still being read.");
  need(artifacts.every((artifact) => isArtifact(artifact) && artifact.run_id === run.id &&
    (artifact.availability === "unavailable" || (artifact.sha256 !== null && artifact.unavailable_reason === null))));
  need(isUnique(artifacts.map(({ id }) => id)));
  const cited = artifacts.flatMap(({ assessment_id }) => assessment_id ?? []);
  if (cited.length > 0) {
    const own = checkedAssessment(of)?.id;
    need(cited.every((id) => id === own));
  }
  return artifacts;
}

function evidenceFacts(of: RunRecords): Projection {
  const { source } = checkedRun(of);
  const artifacts = checkedArtifacts(of);
  need(artifacts.length > 0, "No evidence is recorded for this run.");
  return {
    state: "available",
    facts: artifacts.map((artifact, i) => {
      const { id, sha256, name, artifact_type, availability, unavailable_reason, assessment_id } = artifact;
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

// The names of backend/app/domain/comparison.py and app/services/results.py. Any other text of the API
// is said to be another reason, because it can hold values of a run or an instruction.
const CHECKS = [
  "same_template", "same_solver", "same_solver_settings", "same_reference_quantities", "same_mesh_definition",
  "same_boundary_conditions", "same_assessment_method", "same_mesh_files", "only_flow_direction_differs",
];
const EVIDENCE = ["residual_force_history", "wall_data", "assessment_summary", "input_manifest", "provenance"];
const CHECK = new RegExp(`^Runs are not comparable: (${CHECKS.join("|")}) failed(?: \\([^]*\\))?$`);
const OTHER = "other_reason";
/** What a check is about, where the loaded records have it. Only the API sees the input files of the others. */
const CHECKED: Record<string, (side: Side) => unknown> = {
  same_template: ({ revision }) => revision.configuration.template,
  same_solver: ({ run }) => [run.solver_name, run.solver_version],
  same_solver_settings: ({ revision }) => revision.configuration.solver,
  same_reference_quantities: ({ revision }) =>
    Object.fromEntries(entriesAt(revision.configuration, "physical").filter(([name]) => name !== "angle_of_attack")),
  same_mesh_definition: ({ revision }) => revision.configuration.mesh,
  same_boundary_conditions: ({ revision }) => revision.configuration.boundary_conditions,
  same_assessment_method: ({ assessment }) => assessment?.method_version,
};
const isThere = ({ availability }: Artifact) => availability === "available";
const isPlaced = shaped({ storage_root: isStated, relative_path: isStated });
/** What a reason says about one run, without its details, and whether the records agree with it. */
const REASONS: [RegExp, category: string, holds: (side: Side, stated: string) => boolean][] = [
  [/^the result is synthetic test data, not CFD$/, "synthetic_test_data", ({ run }) => run.origin === "synthetic"],
  [/^execution status is ([A-Z]+), not COMPLETED$/, "execution_not_completed", ({ run }, status) => status !== "COMPLETED" && status === run.status],
  [/^solver exit code is (None|-?\d+), not 0$/, "solver_exit_code_not_zero", ({ run }, code) => code !== "0" && code === String(run.exit_code ?? "None")],
  [/^no assessment is recorded$/, "not_assessed", ({ assessment }) => assessment === null],
  // A converged assessment without lift or drag is damaged, so only its pressure record can be missing.
  [/^force coefficients are incomplete$/, "coefficients_incomplete",
    ({ assessment }) => assessment?.numerical_convergence === "converged" && assessment.pressure_integration === null],
  [/^numerical convergence is (not_converged) \([^]*\)$/, "not_converged", ({ assessment }, state) => assessment?.numerical_convergence === state],
  [/^numerical convergence is (not_assessable) \([^]*\)$/, "not_assessable", ({ assessment }, state) => assessment?.numerical_convergence === state],
  ...EVIDENCE.map((kind): [RegExp, string, (side: Side) => boolean] =>
    [new RegExp(`^required evidence is unavailable: ${kind}$`), `required_evidence_unavailable: ${kind}`,
      ({ listed }) => !listed.some((file) => file.artifact_type === kind && isThere(file))]),
  // A file that is recorded and could not be read. A place that is not allowed can be named by its root alone.
  [/^Evidence location is not allowed: ([^/]+)$/, "evidence_not_readable",
    ({ listed }, root) => listed.some((file) => isThere(file) && file.storage_root === root)],
  [/^Evidence (?:is missing|was modified|location is not (?:usable|allowed)): ([^]+)$/, "evidence_not_readable",
    ({ listed }, place) => listed.some((file) => isThere(file) && `${file.storage_root ?? ""}/${file.relative_path ?? ""}` === place)],
  [/^The evidence record is incomplete$/, "evidence_record_incomplete",
    ({ listed }) => listed.some((file) => isThere(file) && (file.storage_root === null || file.relative_path === null))],
];

const isAnswer = shaped({
  status: oneOf("compared", "withheld"),
  reasons: (value) => Array.isArray(value) && value.every(isStated),
  compatibility: (value) => Array.isArray(value) && value.length > 0 &&
    value.every(shaped({ check: isStated, passed: isBoolean, detail: orNull(isText) })),
  warnings: (value) => Array.isArray(value) && value.every(shaped({ warning: isWarning, run_ids: Array.isArray })),
  runs: (value) => Array.isArray(value) && value.length === 2 && value.every(shaped({
    cl: orNull(isNumber), cd: orNull(isNumber),
    evidence: (list) => Array.isArray(list) && list.every(shaped({ artifact_id: isId, name: isStated, sha256: orNull(isSha256) })),
  })),
});

type Side = ReturnType<typeof checkedSide>;
/** One run of the answer, if everything that the answer says about it is also in the loaded records. */
function checkedSide(role: Role, side: RunRecords, answer: Comparison) {
  const found = answer.runs[role === "reference" ? 0 : 1];
  const { revision, source } = checkedRun(side);
  const [assessment, artifacts, { run }] = [checkedAssessment(side), checkedArtifacts(side), side];
  need(found?.role === role && shaped({
    run_id: exactly(run.id), origin: exactly(run.origin), archive_reference: exactly(run.archive_reference),
    execution_status: exactly(run.status), case_id: exactly(side.caseId), revision_id: exactly(revision.id),
    revision_number: exactly(revision.revision_number), configuration_sha256: exactly(revision.configuration_sha256),
    reynolds_number: exactly(revision.reynolds_number), angle_of_attack_deg: exactly(revision.angle_of_attack_deg),
    numerical_convergence: exactly(assessment?.numerical_convergence ?? null),
    physical_validation_status: exactly(assessment?.physical_validation_status ?? null),
  })(found));
  // The API lists every file of these kinds, available or not.
  const listed = artifacts.filter(({ artifact_type }) => EVIDENCE.includes(artifact_type));
  const files = (of: { id: string; name: string; sha256: string | null }[]) => of.map(({ id, name, sha256 }) => JSON.stringify([id, name, sha256]));
  need(sameTexts(files(listed), files(found.evidence.map(({ artifact_id: id, name, sha256 }) => ({ id, name, sha256 })))));
  return { role, run, found, revision, assessment, listed, source };
}

function comparisonFacts(sides: Record<Role, RunRecords>, answer: Comparison): Projection {
  const pair = { reference: sides.reference.run.id, other: sides.other.run.id };
  need(isAnswer(answer) && pair.reference !== pair.other);
  const { status, runs, reasons, compatibility, differences, warnings } = answer;
  need(isUnique(compatibility.map(({ check }) => check)));
  const both = (["reference", "other"] as const).map((role) => {
    const side = checkedSide(role, sides[role], answer);
    return { ...side, source: { ...side.source, pair: { ...pair, role } } };
  });
  // Where the records show what a check was about, it says the same. This decides nothing: the API did.
  for (const { check, passed } of compatibility) if (Object.hasOwn(CHECKED, check)) {
    const [one, other] = both.map((side) => CHECKED[check]?.(side));
    need(passed === (one != null && same(one, other)));
  }
  if (status === "withheld") {
    need(differences === null && reasons.length > 0 && runs.every(({ cl, cd }) => cl === null && cd === null));
    return {
      state: "withheld",
      reasons: [
        ...reasons.map((reason, i): WithheldReason => {
          const path = `reasons[${i}]`;
          const check = CHECK.exec(reason)?.[1];
          if (check !== undefined) {
            need(compatibility.some((one) => one.check === check && !one.passed));
            return { category: `check_failed: ${check}`, source: { path, pair } };
          }
          for (const side of both) {
            const { role, found, source } = side;
            const start = `${role} run ${found.archive_reference ?? found.run_id}: `;
            if (!reason.startsWith(start)) continue;
            const text = reason.slice(start.length);
            const [pattern, category = OTHER, holds] = REASONS.find(([one]) => one.test(text)) ?? [];
            need(holds === undefined || holds(side, pattern?.exec(text)?.[1] ?? ""));
            return { category, source: { ...source, path } };
          }
          return { category: OTHER, source: { path, pair } };
        }),
        ...compatibility.flatMap(({ check, passed }, i) => passed ? [] :
          [{ category: CHECKS.includes(check) ? `check_failed: ${check}` : OTHER, source: { path: `compatibility[${i}]`, pair } }]),
      ],
    };
  }
  need(reasons.length === 0 && differences !== null && sameTexts(compatibility.map(({ check }) => check), CHECKS) &&
    compatibility.every(({ passed }) => passed));
  for (const { role, run, assessment, listed, found } of both) {
    need(run.origin !== "synthetic" && run.status === "COMPLETED" && assessment?.numerical_convergence === "converged");
    need(found.cl === assessment.cl && found.cd === assessment.cd && at(assessment, "pressure_integration", "agrees") === true);
    // The API reads every available file of these kinds, so each has its place in the record.
    need(EVIDENCE.every((kind) => listed.some((file) => file.artifact_type === kind && isThere(file))));
    need(listed.filter(isThere).every(isPlaced));
    // Every limitation of the run is in the answer, and no other is said to be about it.
    const own = warnings.filter(({ run_ids }) => run_ids.includes(pair[role])).map(({ warning }) => JSON.stringify(warning.message));
    need(sameTexts(own, assessment.warnings.map((warning) => JSON.stringify(at(warning, "message")))));
  }
  const changes = (["cl", "cd"] as const).flatMap((key) => {
    const { reference, other, absolute_difference: change, relative_difference: ratio, relative_difference_note: note } = differences[key];
    const name = key === "cl" ? "Cl" : "Cd";
    need(isNumber(reference) && isNumber(other) && isNumber(change) && reference === runs[0]?.[key] && other === runs[1]?.[key]);
    // The sign has to be that of the other run minus the reference. Equal values have no difference.
    need(change > 0 === other > reference && change < 0 === other < reference);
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
