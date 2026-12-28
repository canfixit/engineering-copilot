// SPDX-License-Identifier: Apache-2.0
// What the assistant quotes from the records, each value with the place it comes from. Plain text
// only: nothing that is stored becomes a link, a command or an instruction.
import type { Topic } from "../copilot/contract";
import type { Projection, Source } from "../copilot/facts";
import { exact, signed, words } from "../format";
import { Digits, Field, Fields, Stated, Table } from "./ui";

const LIMITS: Record<Topic, string> = {
  template: "This is what the API offers, not whether a choice suits a purpose.",
  run: "The execution says whether the solver ended, not whether its result is right.",
  assessment: "Numerical convergence means that the recorded criteria were met. It is no physical validation. " +
    "Read the residual and force histories together with the fields, which this page shows under Figures.",
  evidence: "The hashes are the recorded ones. The files are not checked here. " +
    "Read the residual and force histories together with the fields, which this page shows under Figures.",
  comparison: "Only the API decides whether two runs can be compared, and only it calculates differences. " +
    "They are no physical validation.",
};

/** Every identifier of a source, in full. */
function cited({ runId, configurationSha256, template, pair, assessmentId, methodVersion, artifactId, sha256 }: Source): [string, string][] {
  const all: [string, string | undefined][] = [
    ["Template", template && `${template.id}, version ${template.version}`], ["Definition SHA-256", template?.definitionSha256],
    ["Reference run", pair?.reference], ["Other run", pair?.other], ["Role", pair?.role], ["Run", runId],
    ["Configuration SHA-256", configurationSha256], ["Assessment", assessmentId], ["Method version", methodVersion],
    ["Artifact", artifactId], ["SHA-256", sha256],
  ];
  return all.flatMap(([label, value]) => value === undefined ? [] : [[label, value]]);
}

export function Explained({ topic, of }: { topic: Topic; of: Projection }) {
  if (of.state === "unavailable") return null;
  const rows = of.state === "withheld"
    ? of.reasons.map(({ category, source }) => ({ label: words(category), source, value: null }))
    : of.facts.map(({ label, value, unit, source }) => ({
      label, source,
      value: typeof value === "string" ? value : /absolute_difference$|relative_difference$/.test(source.path)
        ? <Digits>{signed(value, exact)}</Digits> : <Stated value={value} {...(unit !== undefined && { unit })} />,
    }));
  const citations = rows.map(({ source }) => cited(source));
  const has = (list: [string, string][], [label, value]: [string, string]) => list.some(([l, v]) => l === label && v === value);
  const common = citations[0]?.filter((one) => citations.every((list) => has(list, one))) ?? [];
  const what = of.state === "withheld" ? "Reasons of the API" : "Recorded facts";
  return (
    <>
      <Fields>{common.map(([label, value]) => <Field key={label} label={label}><code>{value}</code></Field>)}</Fields>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${what}, scrollable`}>
        <Table caption={what} head={[of.state === "withheld" ? "Reason" : "Fact", ...(of.state === "withheld" ? [] : ["Value"]), "Source"]}>
          {rows.map(({ label, value, source }, i) => (
            <tr key={i}>
              <th scope="row">{label}</th>
              {value !== null && <td className="path">{value}</td>}
              <td>
                <code>{source.path}</code>
                {citations[i]?.filter((one) => !has(common, one)).map(([name, id]) => <small key={name}>{name} <code>{id}</code></small>)}
              </td>
            </tr>
          ))}
        </Table>
      </div>
      <p className="hint">
        {LIMITS[topic]} Hypotheses: none. Why something is so, or what another case would give, is not recorded, and is for a
        person to propose and test.
      </p>
    </>
  );
}
