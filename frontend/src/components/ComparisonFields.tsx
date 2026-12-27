// SPDX-License-Identifier: Apache-2.0
// The recorded pressure and velocity images of two runs, the same quantity side by side.
// Mounted only while the API compares this pair, and anew for every request.
import { useState } from "react";

import { loadImage } from "../api/client";
import { type Figure, FIELDS } from "../figures";
import { exact, runName } from "../format";
import { evidenceOf, type PairProps, type PairRun, useRunFile } from "../pair";
import { Frame } from "./Figures";
import { Picture } from "./Picture";
import { Empty, Loaded, OriginBadge } from "./ui";

const ROLE: Record<PairRun["role"], string> = { reference: "Reference run", other: "Other run" };

export function ComparisonFields({ pair }: PairProps) {
  const [chosen, setChosen] = useState<string>();
  const sides = [pair.reference, pair.other];
  const recorded = sides.flatMap((side) => {
    const evidence = evidenceOf(side);
    return evidence.state === "ready" ? evidence.value.figures.filter((f) => f.isField) : [];
  });
  // A quantity that only one run has is offered too. The other side then says that it has none.
  const quantities = FIELDS.filter((name) => recorded.some((f) => f.label === name));
  const quantity = chosen ?? quantities[0];
  return (
    <>
      {quantities.length > 0 && (
        <>
          <div className="choices" role="group" aria-label="Quantity shown for both runs">
            <span>Both runs</span>
            {quantities.map((name) => (
              <button key={name} type="button" aria-pressed={name === quantity} onClick={() => { setChosen(name); }}>
                {name}
              </button>
            ))}
          </div>
          <p className="note">
            Each image has its own colour scale and proportions. No record says that two images share
            a scale, so the same colour can stand for different values. Read each image against its
            own scale.
          </p>
        </>
      )}
      <div className="sides">
        {sides.map((side) => <Side key={side.role} of={side} quantity={quantity} />)}
      </div>
    </>
  );
}

function Side({ of, quantity }: { of: PairRun; quantity: string | undefined }) {
  const id = `field-${of.role}`;
  const angle = of.revision ? `${exact(of.revision.angle_of_attack_deg)}°` : "angle not recorded";
  const name = `${ROLE[of.role]}, ${runName(of.run)}, ${angle}`;
  return (
    <div role="group" aria-labelledby={id} className="field-side">
      <div className="field-head">
        <h4 id={id}>{name}</h4>
        <OriginBadge origin={of.run.origin} />
      </div>
      <Loaded of={evidenceOf(of)} what={`the images of the ${of.role} run`}>
        {({ figures }) => {
          const fields = figures.filter((f) => f.isField);
          if (fields.length === 0)
            return (
              <Empty>
                No pressure or velocity image is recorded for the {of.role} run. Images of other
                runs are not shown in its place.
              </Empty>
            );
          const own = fields.filter((f) => f.label === quantity);
          if (own.length === 0)
            return <Empty>No {quantity?.toLowerCase()} image is recorded for the {of.role} run.</Empty>;
          return own.map((figure) => (
            <Field key={figure.artifact.id} figure={figure} of={of} name={name} angle={angle} />
          ));
        }}
      </Loaded>
    </div>
  );
}

function Field({ figure, of, name, angle }: { figure: Figure; of: PairRun; name: string; angle: string }) {
  const { artifact, label, legend } = figure;
  const thing = `${label.toLowerCase()} image of the ${of.role} run`;
  const available = artifact.availability === "available";
  const image = useRunFile(of, loadImage, available ? artifact : null);
  if (!available)
    return <Empty>The {thing} is unavailable. {artifact.unavailable_reason ?? "No reason recorded."}</Empty>;
  return (
    <Loaded of={image} what={`the ${thing}`}>
      {(blob) => (
        <Frame label={`${label}, ${of.role} run, ${angle}`} artifact={artifact} shown={of}>
          {(large) => <Picture blob={blob} alt={`${label}, ${name}, ${of.run.origin}`} legend={legend} large={large} />}
        </Frame>
      )}
    </Loaded>
  );
}
