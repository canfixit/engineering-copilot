// SPDX-License-Identifier: Apache-2.0
// Replaceable. Mounted only while the API compares this pair, and anew for every request.
// Until charts of both runs exist, it says which recorded data each run has for them.
import { evidenceOf, type PairProps } from "../pair";
import type { Source } from "../evidence";
import { Empty, Loaded } from "./ui";

export function ComparisonCharts({ pair }: PairProps) {
  return (
    <>
      <Empty>Charts of both runs together are not available yet. Inspect a run to see its own charts.</Empty>
      <div className="sides">
        {[pair.reference, pair.other].map((side) => (
          <Loaded key={side.role} of={evidenceOf(side)} what={`the chart data of the ${side.role} run`}>
            {({ history, wall }) => (
              <ul aria-label={`Chart data of the ${side.role} run`}>
                <li>{stated(history)}</li>
                <li>{stated(wall)}</li>
              </ul>
            )}
          </Loaded>
        ))}
      </div>
    </>
  );
}

const stated = (of: Source) => ("artifact" in of ? of.artifact.name : of.missing);
