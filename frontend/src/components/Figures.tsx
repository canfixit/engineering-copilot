// SPDX-License-Identifier: Apache-2.0
import { type ReactNode, useMemo, useState } from "react";

import { ApiError, type Artifact, type Assessment, contentUrl, loadImage, type Revision, type Run } from "../api/client";
import { loadHistory, loadWall, type Source, sourceOf } from "../evidence";
import { type Figure, figuresOf } from "../figures";
import { exact, runName, textAt, words } from "../format";
import { type ChartId, CHARTS, historyPlot, type Plot as PlotOf, wallPlot } from "../plots";
import { type Resource, useResource } from "../useResource";
import type { View } from "../view";
import type { RunView } from "./App";
import { Picture } from "./Picture";
import { NONE, Plot } from "./Plot";
import { convergenceTone } from "./RunOverview";
import { Badge, Empty, Failure, Hash, Loaded, OriginBadge } from "./ui";
import { Viewer } from "./Viewer";

const IDS = Object.keys(CHARTS) as ChartId[];
type Shown = { run: Run; assessment: Resource<Assessment | null>; revision: Revision | undefined };

export function Figures({ artifacts, view }: { artifacts: Artifact[]; view: RunView }) {
  const [chosen, setChosen] = useState<string>();
  const { assessment } = view;
  const assessed = assessment.state === "ready" ? assessment.value : null;
  const figures = useMemo(() => figuresOf(artifacts), [artifacts]);
  const sources: Record<(typeof CHARTS)[ChartId]["source"], Source> = {
    residual_force_history: sourceOf(artifacts, "residual_force_history", assessed),
    wall_data: sourceOf(artifacts, "wall_data", assessed),
  };
  const charts = IDS.flatMap((id) => {
    const source = sources[CHARTS[id].source];
    return "artifact" in source ? [{ id, artifact: source.artifact }] : [];
  });
  const available = figures.filter((f) => f.artifact.availability === "available");
  const field = available.find((f) => f.isField);

  const chart = charts.find((c) => c.id === chosen);
  const figure = figures.find((f) => f.artifact.id === chosen);
  const current = chart ?? figure ?? field ?? charts[0] ?? available[0] ?? figures[0];
  const shown = { run: view.run, assessment, revision: view.revision };
  const button = (id: string, label: string, pressed: boolean) => (
    <button key={id} type="button" aria-pressed={pressed} onClick={() => { setChosen(id); }}>{label}</button>
  );
  return (
    <>
      {!field && (
        <Empty>
          No pressure or velocity image is available for this run. Images of other runs are not
          shown in its place.
        </Empty>
      )}
      {Object.entries(sources).map(([type, source]) => "missing" in source && (
        <Empty key={type}>
          {source.missing} {type === "wall_data" ? "Cp and y+ cannot be charted." : "Residuals and forces cannot be charted."}
        </Empty>
      ))}
      {charts.length > 0 && (
        <div className="choices" role="group" aria-label="Interactive charts of this run">
          <span>Charts, this run</span>
          {charts.map(({ id }) => button(id, CHARTS[id].label, current !== undefined && "id" in current && current.id === id))}
        </div>
      )}
      {figures.length > 0 && (
        <div className="choices" role="group" aria-label="Recorded figures">
          <span>Recorded figures</span>
          {figures.map((f) => button(f.artifact.id, f.label, f === current))}
        </div>
      )}
      {current && ("id" in current
        ? CHARTS[current.id].source === "wall_data"
          ? <WallChart key={current.artifact.id} id={current.id as "Cp" | "yPlus"} artifact={current.artifact} shown={shown} />
          : <HistoryChart key={current.artifact.id} id={current.id as "residuals" | "Cl" | "Cd"} artifact={current.artifact} shown={shown} />
        : <FigureView key={current.artifact.id} figure={current} shown={shown} />)}
    </>
  );
}

/** A chart, or the reason why this evidence cannot be drawn as one. */
export function drawn(make: () => PlotOf): PlotOf | ApiError {
  try {
    return make();
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
}
const assessmentOf = ({ assessment }: Shown) => assessment.state === "ready" ? assessment.value : null;

type ChartOf<Id> = { id: Id; artifact: Artifact; shown: Shown };

function HistoryChart({ id, artifact, shown }: ChartOf<"residuals" | "Cl" | "Cd">) {
  const history = useResource(loadHistory, artifact.id);
  const value = history.state === "ready" ? history.value : null;
  const assessment = assessmentOf(shown);
  const plot = useMemo(() => value && drawn(() => historyPlot(id, value, assessment)), [id, value, assessment]);
  return (
    <Loaded of={history} what="the iteration history">
      {() => plot && <Chart key={id} id={id} artifact={artifact} shown={shown} plot={plot} />}
    </Loaded>
  );
}

function WallChart({ id, artifact, shown }: ChartOf<"Cp" | "yPlus">) {
  const wall = useResource(loadWall, artifact.id);
  const value = wall.state === "ready" ? wall.value : null;
  const assessment = assessmentOf(shown);
  const { revision } = shown;
  const plot = useMemo(
    () => value && drawn(() => wallPlot(id, value, assessment, revision)),
    [id, value, assessment, revision],
  );
  return (
    <Loaded of={wall} what="the wall data">
      {() => plot && <Chart key={id} id={id} artifact={artifact} shown={shown} plot={plot} />}
    </Loaded>
  );
}

function Chart({ id, artifact, shown, plot }: ChartOf<ChartId> & { plot: PlotOf | ApiError }) {
  // Kept with its plot, so that a view of one chart is never applied to another.
  const [stored, setStored] = useState<{ plot: PlotOf; view: View }>();
  const [hidden, setHidden] = useState(NONE);
  if (plot instanceof ApiError) return <Failure title="This chart cannot be drawn." error={plot} />;
  const view = stored?.plot === plot ? stored.view : plot.full;
  const angle = shown.revision?.angle_of_attack_deg;
  const label = `${plot.title}${angle === undefined ? "" : `, ${exact(angle)}°`}`;
  return (
    <Frame label={label} artifact={artifact} shown={shown}>
      {(large) => (
        <>
          <Plot
            of={plot}
            view={view}
            onView={(next) => { setStored({ plot, view: next }); }}
            hidden={hidden}
            onHidden={setHidden}
            synthetic={shown.run.origin === "synthetic"}
            large={large}
          />
          {shown.assessment.state === "error" && (
            <p className="plotnote">
              The assessment could not be loaded, so {CHARTS[id].source === "wall_data"
                ? "its warnings are not marked here." : "its final window is not offered here."}
            </p>
          )}
        </>
      )}
    </Frame>
  );
}

function FigureView({ figure, shown }: { figure: Figure; shown: Shown }) {
  const { artifact, label } = figure;
  const { run } = shown;
  const available = artifact.availability === "available";
  const image = useResource(loadImage, available ? artifact.id : null);
  if (!available)
    return <Empty>This figure is unavailable. {artifact.unavailable_reason}</Empty>;
  return (
    <Loaded of={image} what={`the figure “${label}”`}>
      {(blob) => (
        <Frame
          label={label}
          artifact={artifact}
          shown={shown}
          note={figure.bothAngles &&
            "This archived figure draws both angles, 0° and 5°, and not only the selected run. The charts above show this run alone."}
        >
          {(large) => (
            <Picture blob={blob} alt={`${label}, ${runName(run)}, ${run.origin}`} legend={figure.legend} large={large} />
          )}
        </Frame>
      )}
    </Loaded>
  );
}

/** A figure with its provenance, which stays with it when it is expanded. */
export function Frame({ label, artifact, shown, note, children }: {
  label: string;
  artifact: Artifact;
  shown: Shown;
  note?: ReactNode;
  children: (large: boolean) => ReactNode;
}) {
  const { run } = shown;
  const [expanded, setExpanded] = useState(false);
  const assessment = assessmentOf(shown);
  const figure = (large: boolean) => (
    <figure className={run.origin === "synthetic" ? "synthetic" : undefined}>
      {note && <p className="both">{note}</p>}
      {children(large)}
      <figcaption>
        <strong>{label}</strong>
        {run.origin === "synthetic" && <strong className="stamp">Synthetic, not CFD</strong>}
        <span>{artifact.name}</span>
        <span>Origin: {textAt(artifact.provenance, "origin") ?? "not recorded"}</span>
        <span>SHA-256 <Hash value={artifact.sha256} /></span>
        <a href={contentUrl(artifact.id)} target="_blank" rel="noreferrer">Download</a>
        {!large && <button type="button" onClick={() => { setExpanded(true); }}>Expand</button>}
      </figcaption>
    </figure>
  );
  return (
    <>
      {figure(false)}
      {expanded && (
        <Viewer
          title={`${label}, ${runName(run)}`}
          onClose={() => { setExpanded(false); }}
          facts={
            <>
              <OriginBadge origin={run.origin} />
              {assessment && (
                <>
                  <Badge tone={convergenceTone(assessment.numerical_convergence)}>
                    {words(assessment.numerical_convergence)}
                  </Badge>
                  <Badge tone="warn">{words(assessment.physical_validation_status)}</Badge>
                </>
              )}
            </>
          }
        >
          {figure(true)}
        </Viewer>
      )}
    </>
  );
}
