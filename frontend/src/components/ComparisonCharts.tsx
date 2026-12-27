// SPDX-License-Identifier: Apache-2.0
// Both runs of a pair in the same charts. Mounted only while the API compares this pair, and
// anew for every request. Both runs are drawn or neither: one curve alone compares nothing.
import { useMemo, useState } from "react";

import { ApiError, type Artifact, type Assessment, contentUrl, type Revision } from "../api/client";
import { type History, loadHistory, loadWall, type Wall } from "../evidence";
import { exact, textAt, words } from "../format";
import { overlay, type Part } from "../overlay";
import { evidenceOf, type PairProps, type PairRun, useRunFile } from "../pair";
import { historyPlot, type Plot as PlotOf, wallPlot } from "../plots";
import type { Loader, Resource } from "../useResource";
import type { View } from "../view";
import { drawn } from "./Figures";
import { NONE, Plot } from "./Plot";
import { convergenceTone } from "./RunOverview";
import { Badge, Empty, Failure, Hash, Loaded, OriginBadge } from "./ui";
import { Viewer } from "./Viewer";

/** One run's own file of one kind, or why there is none. */
type File<T> = { side: PairRun; artifact: Artifact | null; missing: string | null; content: Resource<T> };
type Make<Id, T> = (id: Id, of: T, assessment: Assessment | null, revision: Revision | undefined) => PlotOf;

export function ComparisonCharts({ pair: { reference, other } }: PairProps) {
  const histories = [useFile(reference, "history", loadHistory), useFile(other, "history", loadHistory)] as const;
  const walls = [useFile(reference, "wall", loadWall), useFile(other, "wall", loadWall)] as const;
  return (
    <>
      <Charts ids={["Cl", "Cd"]} what="iteration history" title="Cl and Cd" files={histories} make={ofHistory} />
      <Charts ids={["Cp", "yPlus"]} what="wall data" title="Cp and y+" files={walls} make={ofWall} />
    </>
  );
}

const ofHistory: Make<"Cl" | "Cd", History> = (id, history, assessment) => historyPlot(id, history, assessment);
const ofWall: Make<"Cp" | "yPlus", Wall> = (id, wall, assessment, revision) => {
  const plot = wallPlot(id, wall, assessment, revision);
  const low = id === "yPlus" && assessment?.warnings.find((w) => textAt(w, "code") === "near_wall_low_yplus");
  const message = low ? textAt(low, "message") : null;
  return message === null ? plot : { ...plot, notes: [...plot.notes, message] };
};

function useFile<T>(side: PairRun, kind: "history" | "wall", load: Loader<T>): File<T> {
  const evidence = evidenceOf(side);
  const source = evidence.state === "ready" ? evidence.value[kind] : null;
  const artifact = source && "artifact" in source ? source.artifact : null;
  const content = useRunFile(side, load, artifact);
  return {
    side,
    artifact,
    missing: source && "missing" in source ? source.missing : null,
    content: evidence.state === "ready" ? content : evidence,
  };
}

const angleOf = ({ revision }: PairRun) => revision ? ` ${exact(revision.angle_of_attack_deg)}°` : "";
const nameOf = (side: PairRun) => {
  const angle = angleOf(side);
  return `${side.role === "reference" ? "Reference" : "Other"}${angle && `,${angle}`}`;
};

type ChartsOf<Id, T> = { files: readonly [File<T>, File<T>]; make: Make<Id, T> };

function Charts<Id extends string, T>({ ids, what, title, files, make }: ChartsOf<Id, T> & {
  ids: Id[];
  what: string;
  title: string;
}) {
  const absent = files.filter((f) => f.missing !== null || f.content.state === "error");
  if (absent.length > 0)
    return (
      <>
        <Empty>{title} are not drawn, because their charts need the {what} of both runs.</Empty>
        {absent.map(({ side, missing, content }) => missing !== null
          ? <Empty key={side.role}>{nameOf(side)}: {missing}</Empty>
          : <Loaded key={side.role} of={content} what={`the ${what} of the ${side.role} run`}>{() => null}</Loaded>)}
      </>
    );
  if (files.some((f) => f.content.state !== "ready"))
    return <Loaded of={{ state: "loading" }} what={`the ${what} of both runs`}>{() => null}</Loaded>;
  return <div className="overlays">{ids.map((id) => <Chart key={id} id={id} files={files} make={make} />)}</div>;
}

/** One run's part of a chart, or why its evidence cannot be drawn. */
function usePart<Id, T>(id: Id, { side, content }: File<T>, make: Make<Id, T>): Part | ApiError | null {
  const value = content.state === "ready" ? content.value : null;
  const { assessment, revision } = side;
  const assessed = assessment.state === "ready" ? assessment.value : null;
  const plot = useMemo(
    () => value && drawn(() => make(id, value, assessed, revision)),
    [id, value, assessed, revision, make],
  );
  const name = nameOf(side);
  return useMemo(() => {
    if (plot === null || plot instanceof ApiError) return plot;
    const unread = "Its assessment could not be read, so its warnings and final window are not shown here.";
    return { name, plot: assessed ? plot : { ...plot, notes: [...plot.notes, unread] } };
  }, [name, plot, assessed]);
}

function Chart<Id extends string, T>({ id, files, make }: ChartsOf<Id, T> & { id: Id }) {
  const reference = usePart(id, files[0], make);
  const other = usePart(id, files[1], make);
  const plot = useMemo(
    () => reference && other && !(reference instanceof ApiError) && !(other instanceof ApiError)
      ? overlay(reference, other) : null,
    [reference, other],
  );
  if (plot) return <Overlaid plot={plot} files={files} />;
  return (
    <div>
      <Empty>This chart is not drawn, because it needs both runs.</Empty>
      {[reference, other].map((part, i) => part instanceof ApiError && files[i] && (
        <Failure key={i} title={`${nameOf(files[i].side)}: this run cannot be drawn.`} error={part} />
      ))}
    </div>
  );
}

/** A chart with the provenance of both runs, which stays with it when it is expanded. */
function Overlaid({ plot, files }: { plot: PlotOf; files: readonly File<unknown>[] }) {
  // Kept with its plot, so that a view of one chart is never applied to another.
  const [stored, setStored] = useState<{ plot: PlotOf; view: View }>();
  const [hidden, setHidden] = useState(NONE);
  const [expanded, setExpanded] = useState(false);
  const label = `${plot.title}, ${files.map(({ side }) => `${side.role}${angleOf(side)}`).join(" and ")}`;
  const synthetic = files.some(({ side }) => side.run.origin === "synthetic");
  const figure = (large: boolean) => (
    <figure className={synthetic ? "synthetic" : undefined} aria-label={label}>
      <Plot
        of={plot}
        view={stored?.plot === plot ? stored.view : plot.full}
        onView={(view) => { setStored({ plot, view }); }}
        hidden={hidden}
        onHidden={setHidden}
        synthetic={synthetic}
        large={large}
      />
      <figcaption>
        {synthetic && <strong className="stamp">Synthetic, not CFD</strong>}
        {files.map(({ side, artifact }) => (
          <div key={side.role} className="source">
            <strong>{nameOf(side)}</strong>
            {side.run.archive_reference && <span>{side.run.archive_reference}</span>}
            <span>Run <code>{side.run.id}</code></span>
            {artifact && (
              <>
                <span>{artifact.name}</span>
                <span>Origin: {textAt(artifact.provenance, "origin") ?? "not recorded"}</span>
                <span>SHA-256 <Hash value={artifact.sha256} /></span>
                <a
                  href={contentUrl(artifact.id)}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Download the file of the ${side.role} run`}
                >
                  Download
                </a>
              </>
            )}
          </div>
        ))}
        {!large && <button type="button" onClick={() => { setExpanded(true); }}>Expand</button>}
      </figcaption>
    </figure>
  );
  return (
    <div>
      <p className="chart-title">{plot.title}</p>
      {figure(false)}
      {expanded && (
        <Viewer
          title={label}
          onClose={() => { setExpanded(false); }}
          facts={files.map(({ side }) => <Facts key={side.role} of={side} />)}
        >
          {figure(true)}
        </Viewer>
      )}
    </div>
  );
}

function Facts({ of }: { of: PairRun }) {
  const assessment = of.assessment.state === "ready" ? of.assessment.value : null;
  return (
    <span className="of">
      {nameOf(of)} <OriginBadge origin={of.run.origin} />
      {assessment && (
        <>
          <Badge tone={convergenceTone(assessment.numerical_convergence)}>{words(assessment.numerical_convergence)}</Badge>
          <Badge tone="warn">{words(assessment.physical_validation_status)}</Badge>
        </>
      )}
    </span>
  );
}
