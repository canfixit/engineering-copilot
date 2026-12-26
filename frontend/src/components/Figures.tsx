// SPDX-License-Identifier: Apache-2.0
import { useCallback, useState } from "react";

import { type Artifact, contentUrl, loadImage, type Run } from "../api/client";
import { type Figure, figuresOf } from "../figures";
import { runName, textAt } from "../format";
import { useResource } from "../useResource";
import { Empty, Hash, Loaded } from "./ui";

export function Figures({ artifacts, run }: { artifacts: Artifact[]; run: Run }) {
  const figures = figuresOf(artifacts);
  const [chosen, setChosen] = useState<string>();
  const current = figures.find((f) => f.artifact.id === chosen)
    ?? figures.find((f) => f.artifact.availability === "available") ?? figures[0];
  const hasField = figures.some((f) => f.isField && f.artifact.availability === "available");
  return (
    <>
      {!hasField && (
        <Empty>
          No pressure or velocity image is available for this run. Images of other runs are not
          shown in its place.
        </Empty>
      )}
      {current && (
        <>
          <div className="choices" role="group" aria-label="Choose a figure">
            {figures.map((figure) => (
              <button
                key={figure.artifact.id}
                type="button"
                aria-pressed={figure === current}
                onClick={() => { setChosen(figure.artifact.id); }}
              >
                {figure.label}
              </button>
            ))}
          </div>
          <FigureView key={current.artifact.id} figure={current} run={run} />
        </>
      )}
    </>
  );
}

function FigureView({ figure: { artifact, label }, run }: { figure: Figure; run: Run }) {
  const available = artifact.availability === "available";
  const image = useResource(loadImage, available ? artifact.id : null);
  if (!available)
    return <Empty>This figure is unavailable. {artifact.unavailable_reason}</Empty>;
  return (
    <figure className={run.origin === "synthetic" ? "synthetic" : undefined}>
      <Loaded of={image} what={`the figure “${label}”`}>
        {(blob) => <Picture blob={blob} alt={`${label}, ${runName(run)}, ${run.origin}`} />}
      </Loaded>
      <figcaption>
        <strong>{label}</strong>
        {run.origin === "synthetic" && <strong className="stamp">Synthetic, not CFD</strong>}
        <span>{artifact.name}</span>
        <span>Origin: {textAt(artifact.provenance, "origin") ?? "not recorded"}</span>
        <span>SHA-256 <Hash value={artifact.sha256} /></span>
        <a href={contentUrl(artifact.id)} target="_blank" rel="noreferrer">Download</a>
      </figcaption>
    </figure>
  );
}

function Picture({ blob, alt }: { blob: Blob; alt: string }) {
  const [broken, setBroken] = useState(false);
  const show = useCallback((element: HTMLImageElement) => {
    const url = URL.createObjectURL(blob);
    element.src = url;
    return () => { URL.revokeObjectURL(url); };
  }, [blob]);
  if (broken) return <p className="error" role="alert">The file is intact but could not be displayed.</p>;
  return <img ref={show} alt={alt} onError={() => { setBroken(true); }} />;
}
