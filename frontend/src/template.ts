// SPDX-License-Identifier: Apache-2.0
// What a person can choose for a case, read from the template the API returned. Nothing here
// knows a value, a unit or a default. A definition that is not understood is refused whole.
import type { Parameters, Template } from "./api/client";
import { at, entriesAt, exact } from "./format";
import { readable } from "./settings";

const KEY = "naca0012";
// The API checks these two against its own calculation. They are no choice.
type Name = Exclude<keyof Parameters, "reference_area" | "reynolds_number">;
const LABELS: Record<Name, string> = {
  angle_of_attack: "Angle of attack",
  freestream_velocity: "Freestream velocity",
  density: "Density",
  kinematic_viscosity: "Kinematic viscosity",
  chord: "Chord",
  span: "Span",
  mesh: "Mesh",
};
const isName = (name: string): name is Name => Object.hasOwn(LABELS, name);

type Value = number | string;
export type Choice = {
  name: Name;
  label: string;
  /** As the API writes it. A mesh has none. */
  unit: string | undefined;
  required: boolean;
  supported: Value[];
  /** What the API uses if nothing is stated. */
  fallback: Value | undefined;
};
export type Understood = { template: Template; choices: Choice[] };
export type Refused = { problem: string };

function choiceOf(name: Name, of: unknown): Choice | null {
  const [unit, required, supported, fallback] =
    [at(of, "unit"), at(of, "required"), at(of, "supported"), at(of, "default")];
  const isValue = (value: unknown): value is Value =>
    name === "mesh" ? typeof value === "string" && value !== "" : Number.isFinite(value);
  const hasUnit = typeof unit === "string" && unit.trim() !== "";
  // A mesh has no unit at all, not one that cannot be read.
  if ((name === "mesh" ? unit !== undefined : !hasUnit) || typeof required !== "boolean") return null;
  if (required !== (name === "angle_of_attack")) return null; // As in the API's request.
  if (!Array.isArray(supported) || supported.length === 0 || !supported.every(isValue)) return null;
  if (required ? fallback !== undefined : !isValue(fallback)) return null;
  return {
    name,
    label: LABELS[name],
    unit: hasUnit ? unit : undefined,
    required,
    supported,
    fallback: isValue(fallback) ? fallback : undefined,
  };
}

function understand(template: Template): Understood | Refused {
  const name = `${template.name}, version ${template.version}`;
  if (template.key !== KEY) return { problem: `This workbench has no form for the template ${name}.` };
  if (template.capabilities.configuration_review !== true)
    return { problem: `The API does not offer a configuration review for the template ${name}.` };
  const defined = new Map(entriesAt(template.parameters));
  const unknown = [...defined.keys()].filter((key) => !isName(key));
  const choices = Object.keys(LABELS).filter(isName).map((key) => choiceOf(key, defined.get(key)));
  if (unknown.length > 0 || choices.includes(null))
    return { problem: `The definition of the template ${name} is not one this workbench understands.` };
  return { template, choices: choices.filter((choice) => choice !== null) };
}

/** Equal only while the template and all of its choices are. Its hash does not cover the choices. */
export function identityOf({ template, choices }: Understood): string {
  const { id, key, version, definition_sha256, capabilities } = template;
  return JSON.stringify([id, key, version, definition_sha256, capabilities, choices]);
}

/** The template a case was made with, and no other version of it. */
export function templateOf(templates: Template[], templateId: string): Understood | Refused {
  const found = templates.filter((t) => t.id === templateId);
  const [template] = found;
  if (!template || found.length > 1) return { problem: `The API does not list the template of this case, ${templateId}.` };
  return understand(template);
}

/** The template for a new case. The API does not say which of several versions is current. */
export function templateForNew(templates: Template[]): Understood | Refused {
  const found = templates.filter((t) => t.key === KEY);
  const [template] = found;
  if (!template) return { problem: "The API lists no NACA 0012 template." };
  if (found.length > 1)
    return { problem: `The API lists ${found.length} versions of the NACA 0012 template, and does not say which one is current.` };
  return understand(template);
}

const RAISED: Record<string, string> = { "−": "⁻", ...Object.fromEntries(Array.from("⁰¹²³⁴⁵⁶⁷⁸⁹", (c, i) => [String(i), c])) };

/** With raised digits, because a choice in a list can hold nothing but text. */
export function written(value: Value, unit: string | undefined): string {
  if (typeof value === "string") return value;
  const shown = readable(unit);
  const number = exact(value).replace(/\^(.*)$/, (_, power: string) => Array.from(power, (c) => RAISED[c] ?? c).join(""));
  return `${number}${shown === undefined || shown === "°" ? shown ?? "" : ` ${shown}`}`;
}

/** `chosen` has the position of each chosen value in `supported`. Anything else is left out. */
export function parametersOf(choices: Choice[], chosen: Partial<Record<string, string>>): Parameters {
  const stated = choices.flatMap(({ name, unit, supported }) => {
    const value = chosen[name] ? supported[Number(chosen[name])] : undefined;
    if (value === undefined) return [];
    return [[name, unit === undefined ? value : { value, unit }] as const];
  });
  // The units are the template's own. The API checks every field again.
  return Object.fromEntries(stated) as Parameters;
}

/** The reverse: the position of exactly the same value in the same unit, or nothing. */
export function chosenIn(choices: Choice[], parameters: Parameters): Partial<Record<string, string>> {
  return Object.fromEntries(choices.flatMap(({ name, unit, supported }) => {
    const stated = parameters[name];
    if (unit !== undefined && at(stated, "unit") !== unit) return [];
    const index = supported.indexOf((unit === undefined ? stated : at(stated, "value")) as Value);
    return index < 0 ? [] : [[name, String(index)]];
  }));
}
