// SPDX-License-Identifier: Apache-2.0
// Replaceable. Mounted only while the API compares this pair, and anew for every request.
// Until fields can be shown side by side, it says which images each run has.
import { evidenceOf, type PairProps } from "../pair";
import { Empty, Loaded } from "./ui";

export function ComparisonFields({ pair }: PairProps) {
  return (
    <>
      <Empty>Fields side by side are not available yet. Inspect a run to see its own images.</Empty>
      <div className="sides">
        {[pair.reference, pair.other].map((side) => (
          <Loaded key={side.role} of={evidenceOf(side)} what={`the images of the ${side.role} run`}>
            {({ figures }) => {
              const fields = figures.filter((f) => f.isField);
              return fields.length === 0
                ? <Empty>No pressure or velocity image is recorded for the {side.role} run.</Empty>
                : (
                  <ul aria-label={`Field images of the ${side.role} run`}>
                    {fields.map(({ artifact, label }) => (
                      <li key={artifact.id}>
                        {label}
                        {artifact.availability !== "available" &&
                          `, unavailable. ${artifact.unavailable_reason ?? "No reason recorded."}`}
                      </li>
                    ))}
                  </ul>
                );
            }}
          </Loaded>
        ))}
      </div>
    </>
  );
}
