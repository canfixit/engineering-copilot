// SPDX-License-Identifier: Apache-2.0
// Values of one configuration, or of two side by side.
import { exact } from "../format";
import type { Setting } from "../settings";
import { Digits, Hash, Stated, Table } from "./ui";

/** Without `reference`, only the other configuration is listed. */
export function Settings({ caption, of, reference, other }: {
  caption: string;
  of: Setting[];
  reference: string | undefined;
  other: string;
}) {
  return (
    <Table caption={caption} head={["Setting", ...(reference === undefined ? [] : [reference]), other]}>
      {of.map((s) => (
        <tr key={s.path}>
          <th scope="row">{s.label} <small>{s.group}</small></th>
          {(reference === undefined ? [s.other] : [s.reference, s.other]).map((value, i) => (
            <td key={i}><Recorded value={value} unit={s.unit} hash={s.path.includes("sha256")} /></td>
          ))}
        </tr>
      ))}
    </Table>
  );
}

function Recorded({ value, unit, hash }: { value: unknown; unit: string | undefined; hash: boolean }) {
  if (value === undefined || value === null) return <span className="missing">Not recorded</span>;
  if (typeof value === "number") return <Stated value={value} {...(unit && { unit })} />;
  if (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "number"))
    return (
      <span className="number">
        ({value.map((v, i) => <span key={i}>{i > 0 && ", "}<Digits>{exact(v)}</Digits></span>)}){unit && ` ${unit}`}
      </span>
    );
  if (Array.isArray(value)) return <ul>{value.map((v, i) => <li key={i}>{String(v)}</li>)}</ul>;
  if (hash && typeof value === "string") return <Hash value={value} />;
  return <>{typeof value === "string" ? value : JSON.stringify(value)}</>;
}
