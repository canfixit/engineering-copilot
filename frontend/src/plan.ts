// SPDX-License-Identifier: Apache-2.0
// What has to be in view before anyone decides about a plan. It has to be about this attempt, and
// have everything the API's plan has. If not, nothing can be decided. No hash is calculated here.
import type { Execution, Plan, Proposal } from "./api/client";
import { at, entriesAt, numberAt, textAt } from "./format";
import { type Check, isId, isObject, isSha256, isText, shaped } from "./shape";

const isNumber: Check = (value) => typeof value === "number" && Number.isFinite(value);
const isTexts: Check = (value) => Array.isArray(value) && value.length > 0 && value.every(isText);
const isImage: Check = (value) => isText(value) && /^sha256:[0-9a-f]{64}$/.test(value);
const isHashes: Check = (value) => isObject(value) && Object.values(value).length > 0 && Object.values(value).every(isSha256);

/** The document that backend/app/domain/execution.py builds, schema 1. */
const isPlan = shaped({
  schema: (value) => value === 1,
  execution_id: isId,
  result_origin: isText,
  result_statement: isText,
  project: shaped({ id: isId, name: isText }),
  case: shaped({ id: isId, name: isText }),
  configuration: shaped({
    proposal_id: isId, revision_id: isId, revision_number: isNumber, sha256: isSha256, approval_id: isId, approved_by: isText,
    angle_of_attack_deg: isNumber, freestream_velocity_m_s: isNumber, reynolds_number: isNumber, iterations: isNumber,
  }),
  inputs: shaped({ manifest_sha256: isSha256, files: isHashes }),
  mesh: shaped({ sha256: isSha256, quality: shaped({ cells: isNumber, passed: (value) => typeof value === "boolean" }) }),
  solver: shaped({
    name: isText, version: isText, package: isText,
    binary: shaped({ path: isText, sha256: isSha256, matches_package: (value) => typeof value === "boolean" }),
  }),
  image: isImage,
  command: shaped({ launcher: isText, container: isTexts, solver: isTexts, limits: isText }),
  code: shaped({ sha256: isSha256, covers: isTexts, application_image: isText, git_commit: isText, modified_files: isNumber }),
  still_required: isText,
});

// The only command that src/simulation/launch.py builds. Text that is anything else is not shown.
const LIMITS = /^--[a-z-]+=[0-9a-z.]+( --[a-z-]+=[0-9a-z.]+)*$/;
const isKnownCommand = (command: unknown, angle: number | null) =>
  textAt(command, "launcher") === "scripts/run-case.sh" &&
  JSON.stringify(at(command, "container")) === JSON.stringify([
    "python", "-m", "simulation.run", String(angle), "--plan", "/plan.json", "--authorisation", "/authorisation.json",
  ]) &&
  JSON.stringify(at(command, "solver")) === JSON.stringify(["/usr/bin/simpleFoam"]) &&
  LIMITS.test(textAt(command, "limits") ?? "");

// What every OpenFOAM mesh consists of. There can be more, such as the sets of checkMesh. One hash of
// them all does not say which files were reviewed.
const MESH = ["points", "faces", "owner", "neighbour", "boundary"].map((name) => `constant/polyMesh/${name}`);

export type ReviewedPlan = {
  digest: string;
  document: Plan["plan"];
  /** By path. The inputs are those of the approved configuration, the others make up the mesh. */
  inputs: [string, string][];
  mesh: [string, string][];
};

export function planOf({ execution_id, plan_sha256, plan }: Plan, of: Execution, proposal: Proposal): ReviewedPlan | { problem: string } {
  if (!isPlan(plan)) return { problem: "The plan does not have everything that has to be reviewed." };
  const files = entriesAt(plan, "inputs", "files") as [string, string][];
  const revision = proposal.proposed_revision;
  const approved = new Map(entriesAt(revision?.configuration, "input_sha256"));
  const isMesh = (path: string) => path.startsWith("constant/polyMesh/");
  const inputs = files.filter(([path]) => !isMesh(path));
  const same = (path: string[], expected: unknown) => at(plan, ...path) === expected;
  const { authorisation: decided } = of;
  const facts: [string, boolean][] = [
    ["plan hash", plan_sha256 === of.plan_sha256],
    ["execution", execution_id === of.id && same(["execution_id"], of.id)],
    ["case", same(["case", "id"], proposal.case_id)],
    ["proposal", same(["configuration", "proposal_id"], of.proposal_id) && of.proposal_id === proposal.id],
    ["configuration", same(["configuration", "sha256"], of.configuration_sha256) &&
      of.configuration_sha256 === revision?.configuration_sha256 && same(["configuration", "revision_id"], of.revision_id)],
    ["angle of attack", numberAt(plan, "configuration", "angle_of_attack_deg") === revision?.angle_of_attack_deg],
    ["configuration approval", same(["configuration", "approval_id"], of.configuration_approval_id) &&
      of.configuration_approval_id === proposal.decision?.id],
    ["input manifest", same(["inputs", "manifest_sha256"], of.input_manifest_sha256)],
    ["mesh", same(["mesh", "sha256"], of.mesh_sha256)],
    ["image", same(["image"], of.environment_image)],
    ["solver", same(["solver", "name"], of.solver_name) && same(["solver", "version"], of.solver_version)],
    ["origin of the result", same(["result_origin"], of.result_origin)],
    ["command", isKnownCommand(at(plan, "command"), numberAt(plan, "configuration", "angle_of_attack_deg"))],
    ["authorised plan", decided === null || (decided.plan_sha256 === plan_sha256 && decided.execution_id === of.id)],
  ];
  const wrong = facts.find(([, matches]) => !matches);
  if (wrong) return { problem: `The ${wrong[0]} is not the one that belongs to this attempt.` };
  if (inputs.length !== approved.size || !inputs.every(([path, hash]) => approved.get(path) === hash))
    return { problem: "The input files are not the ones of the approved configuration." };
  const missing = MESH.find((path) => !files.some(([name]) => name === path));
  if (missing) return { problem: `The hash of the mesh file ${missing} is missing.` };
  return { digest: plan_sha256, document: plan, inputs, mesh: files.filter(([path]) => isMesh(path)) };
}
