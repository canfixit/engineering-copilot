// SPDX-License-Identifier: Apache-2.0
// What a checked proposal has to contain before it can be reviewed, whether it is the answer to the
// check or was read later. Only presence and form are checked. No hash is calculated here.
import { type Check, exactly, isObject, isSha256, isText, orNull, shaped } from "./shape";

const isStated: Check = (value) => isText(value) && value.trim() !== "";
const isNumber: Check = (value) => typeof value === "number" && Number.isFinite(value);
const isVector: Check = (value) => Array.isArray(value) && value.length === 3 && value.every(isNumber);
const listOf = (check: Check): Check => (value) => Array.isArray(value) && value.every(check);
const isQuantity = shaped({ value: isNumber, unit: isStated });
const all = (names: string[], check: Check) => shaped(Object.fromEntries(names.map((name) => [name, check])));

// The input files of the NACA 0012 template, the only one that this interface understands.
const hasFiles = all([
  "0/U", "0/k", "0/nut", "0/omega", "0/p", "constant/transportProperties", "constant/turbulenceProperties",
  "proposal.json", "system/blockMeshDict", "system/controlDict", "system/fvSchemes", "system/fvSolution",
], isSha256);
const hasHashes: Check = (value) => hasFiles(value) && isObject(value) && Object.values(value).every(isSha256);

/** The document that backend/app/domain/configuration.py builds, schema 1. */
const CONFIGURATION = {
  schema: exactly(1),
  template: shaped({ key: isStated, version: isStated, definition_sha256: isSha256 }),
  physical: all(["angle_of_attack", "freestream_velocity", "density", "kinematic_viscosity", "chord", "span"], isQuantity),
  derived: shaped({
    reference_area: isNumber, reynolds_number: isNumber, dynamic_pressure: isNumber, kinematic_dynamic_pressure: isNumber,
    velocity_components: isVector, drag_direction: isVector, lift_direction: isVector,
  }),
  solver: shaped({
    application: isStated, openfoam_version: isStated, algorithm: isStated, iterations: isNumber, turbulence_model: isStated,
  }),
  mesh: shaped({
    variant: isStated, cells: isNumber, surface_intervals_per_side: isNumber, wake_intervals_per_side: isNumber,
    radial_layers: isNumber,
  }),
  boundary_conditions: all(["airfoil", "farfield", "outlet", "frontAndBack"], isStated),
  assumptions: (value: unknown) => listOf(isStated)(value) && (value as unknown[]).length > 0,
  conventions: all(["aerofoil", "pitching_moment"], isStated),
};
/** The archive has one configuration whose input files were not kept. It can only be the current one. */
export const isRecorded = shaped({ ...CONFIGURATION, input_sha256: orNull(hasHashes) });

/** A reason or a warning. Not each is about one field. */
export const isIssue = shaped({ category: isStated, code: isStated, field: orNull(isStated), message: isStated });
export const areReasons: Check = (value) => listOf(isIssue)(value) && (value as unknown[]).length > 0;

/** Everything there is to review, except the configuration that it was compared with. */
export const isComplete = shaped({
  proposed_revision: shaped({
    revision_number: isNumber, chord_m: isNumber, span_m: isNumber, reference_area_m2: isNumber, reynolds_number: isNumber,
    configuration: shaped({ ...CONFIGURATION, input_sha256: hasHashes }), configuration_sha256: isSha256,
  }),
  differences: listOf(shaped({ field: isStated })),
  validation: shaped({
    valid: exactly(true), classification: isStated, warnings: listOf(isIssue), defaulted_parameters: listOf(isStated),
    demonstrated_by_runs: listOf(isStated),
  }),
});
