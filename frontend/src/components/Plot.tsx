// SPDX-License-Identifier: Apache-2.0
import { type KeyboardEvent, type PointerEvent, useEffect, useId, useMemo, useRef, useState } from "react";

import { type Box, draw, type Drawing } from "../chartjs";
import { exact, MISSING, rounded } from "../format";
import { drawable, fitted, type Plot as PlotOf } from "../plots";
import { digitsFor, nearest, pan, type Range, valueAt, type View, within, zoom } from "../view";
import { Digits } from "./ui";

type Position = { x: number; y: number };
/** What is read. One that is held stays when the pointer moves on, and is written exactly. */
type Reading = { x: number; held: boolean };
/** One curve at that place. Without a `y`, nothing is recorded there. */
type Read = { name: string; colour: string; x: number; y: number | null };
type Drag = { from: Position; view: View; area: Box };
const SMALL = 8; // Pixels. A shorter drag is a click, or has no height or width of its own.
const STEP = 1.5;
const PAN = 0.1; // Of the visible range, for each press of an arrow key.

/** Kept outside the plot, so that a chart and its expanded copy show the same. */
export type Hidden = ReadonlySet<string>;
export const NONE: Hidden = new Set();

export function Plot({ of, view, onView, hidden, onHidden, synthetic, large }: {
  of: PlotOf;
  view: View;
  onView: (view: View) => void;
  hidden: Hidden;
  onHidden: (hidden: Hidden) => void;
  synthetic: boolean;
  large: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Drawing>(null);
  const drag = useRef<Drag>(null);
  const [mode, setMode] = useState<"zoom" | "pan">("zoom");
  const [reading, setReading] = useState<Reading | null>(null);
  const [selection, setSelection] = useState<Box | null>(null);
  const rangeId = useId();

  // Only what is visible can be read, so a reading never names a place outside the view.
  const visible = useMemo(() => of.series.map((s) => s.points.filter((p) => within(p.x, view.x))), [of, view]);
  const columns = useMemo(() => visible.map((points) => points.map((p) => p.x)), [visible]);
  const xs = useMemo(() => [...new Set(columns.flat())].sort((a, b) => a - b), [columns]);
  const x = reading && xs.includes(reading.x) ? reading.x : null;
  const held = x !== null && reading?.held === true;
  const digits = of.y.log ? 6 : digitsFor(view.y);
  const readings = useMemo(() => x === null ? [] : of.series.flatMap((s, i): Read[] => {
    const point = visible[i]?.[nearest(columns[i] ?? [], x)];
    if (hidden.has(s.name)) return [];
    const curve = { name: s.name, colour: s.colour };
    if (of.x.exactly && point?.x !== x) return [{ ...curve, x, y: null }];
    return point ? [{ ...curve, ...point }] : [];
  }), [of, visible, columns, x, hidden]);

  useEffect(() => {
    if (!canvas.current) return;
    const created = draw(canvas.current, of, synthetic);
    drawing.current = created;
    return () => { created.destroy(); };
  }, [of, synthetic]);
  useEffect(() => { drawing.current?.show(view, hidden); }, [of, synthetic, view, hidden]);
  useEffect(() => {
    const points = readings.flatMap((r) => r.y !== null && drawable(r.y, of.y) ? [{ ...r, y: r.y }] : []);
    drawing.current?.overlay({ cursor: x === null ? null : { x, points }, selection });
  }, [of, synthetic, x, readings, selection]);

  const whole = view.x === of.full.x && view.y === of.full.y;
  const reset = () => { onView(of.full); onHidden(NONE); };
  const fraction = ({ x: px, y: py }: Position, area: Box): Position => {
    const up = (area.bottom - py) / (area.bottom - area.top);
    return { x: (px - area.left) / (area.right - area.left), y: of.y.reversed ? 1 - up : up };
  };
  const scaled = (factor: number, centre: Position): View => ({
    x: zoom(view.x, centre.x, factor, of.full.x, of.x.log),
    y: zoom(view.y, centre.y, factor, of.full.y, of.y.log),
  });

  const locate = (event: { clientX: number; clientY: number }): Position => {
    const box = canvas.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };

  // React listens for the wheel passively, which would scroll the page as well.
  const wheel = useRef<(event: WheelEvent) => void>(null);
  useEffect(() => {
    wheel.current = (event) => {
      const area = drawing.current?.area();
      const position = area && inside(locate(event), area);
      if (!area || !position) return;
      event.preventDefault();
      onView(scaled(event.deltaY < 0 ? STEP : 1 / STEP, fraction(position, area)));
    };
  });
  useEffect(() => {
    const element = canvas.current;
    if (!element || !large) return;
    const listener = (event: WheelEvent) => { wheel.current?.(event); };
    element.addEventListener("wheel", listener, { passive: false });
    return () => { element.removeEventListener("wheel", listener); };
  }, [large]);

  const read = (index: number, hold: boolean) => {
    const found = xs[index];
    setReading(found === undefined ? null : { x: found, held: hold });
  };
  const nearestTo = (position: Position, area: Box) =>
    nearest(xs, valueAt(view.x, fraction(position, area).x, of.x.log));
  /** A second click on what is held lets it go. */
  const click = (position: Position, area: Box) => {
    const index = nearestTo(position, area);
    read(index, !(held && xs[index] === x));
  };
  const down = (event: PointerEvent<HTMLCanvasElement>) => {
    const area = drawing.current?.area();
    const from = area && inside(locate(event), area);
    if (event.button !== 0 || !area || !from) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { from, view, area };
  };
  const move = (event: PointerEvent) => {
    const position = locate(event);
    const active = drag.current;
    if (!active) {
      const area = drawing.current?.area();
      if (held) return;
      if (area && inside(position, area)) read(nearestTo(position, area), false);
      else setReading(null);
      return;
    }
    const { from, area } = active;
    if (mode === "zoom") { setSelection(boxOf(from, position, area)); return; }
    const [a, b] = [fraction(from, area), fraction(position, area)];
    onView({
      x: pan(active.view.x, a.x - b.x, of.full.x, of.x.log),
      y: pan(active.view.y, a.y - b.y, of.full.y, of.y.log),
    });
  };
  const up = (event: PointerEvent) => {
    const active = drag.current;
    drag.current = null;
    setSelection(null);
    if (!active) return;
    const { from, area } = active;
    const box = boxOf(from, locate(event), area);
    if (mode === "pan") {
      if (box.right - box.left < SMALL && box.bottom - box.top < SMALL) click(from, area);
      return;
    }
    if (box.right - box.left < SMALL) { click(from, area); return; }
    const [a, b] = [fraction({ x: box.left, y: box.bottom }, area), fraction({ x: box.right, y: box.top }, area)];
    const range: View["x"] = [valueAt(view.x, a.x, of.x.log), valueAt(view.x, b.x, of.x.log)];
    // A sideways drag chooses a range only, so the height follows the data in it.
    if (box.bottom - box.top < 2 * SMALL) { onView(fitted(of, range, hidden)); return; }
    const [low, high] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    onView({ x: range, y: [valueAt(view.y, low, of.y.log), valueAt(view.y, high, of.y.log)] });
  };

  const key = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? 25 : 1;
    const last = xs.length - 1;
    const go = (index: number) => { read(Math.min(Math.max(index, 0), last), true); };
    // Fractions of the view, to the right and upwards as seen.
    const shift = (right: number, up: number) => {
      onView({
        x: pan(view.x, right, of.full.x, of.x.log),
        y: pan(view.y, of.y.reversed ? -up : up, of.full.y, of.y.log),
      });
    };
    const arrows: Record<string, () => void> = mode === "pan" ? {
      ArrowRight: () => { shift(PAN, 0); },
      ArrowLeft: () => { shift(-PAN, 0); },
      ArrowUp: () => { shift(0, PAN); },
      ArrowDown: () => { shift(0, -PAN); },
    } : {
      ArrowRight: () => { go(x === null ? 0 : xs.indexOf(x) + step); },
      ArrowLeft: () => { go(x === null ? last : xs.indexOf(x) - step); },
    };
    const actions: Record<string, () => void> = {
      ...arrows,
      Home: () => { go(0); },
      End: () => { go(last); },
      "+": () => { onView(scaled(STEP, { x: 0.5, y: 0.5 })); },
      "=": () => { onView(scaled(STEP, { x: 0.5, y: 0.5 })); },
      "-": () => { onView(scaled(1 / STEP, { x: 0.5, y: 0.5 })); },
      "0": reset,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };
  const finalWindow = of.window;
  const centre = { x: 0.5, y: 0.5 };

  return (
    <div className="plot">
      <div className="plotbar">
        <div className="legend" role="group" aria-label="Show or hide a curve">
          {of.series.map((s) => (
            <button
              key={s.name}
              type="button"
              aria-pressed={!hidden.has(s.name)}
              onClick={() => {
                const next = new Set(hidden);
                if (!next.delete(s.name)) next.add(s.name);
                onHidden(next);
              }}
            >
              <svg width="30" height="8" aria-hidden="true">
                <line x1="0" y1="4" x2="30" y2="4" stroke={s.colour} strokeWidth="2.5" strokeDasharray={s.dash.join(" ")} />
              </svg>
              {s.name}
            </button>
          ))}
        </div>
        <div className="tools" role="group" aria-label="View">
          <button type="button" aria-pressed={mode === "zoom"} onClick={() => { setMode("zoom"); }}>Box zoom</button>
          <button type="button" aria-pressed={mode === "pan"} onClick={() => { setMode("pan"); }}>Pan</button>
          <button type="button" aria-label="Zoom in" onClick={() => { onView(scaled(STEP, centre)); }}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => { onView(scaled(1 / STEP, centre)); }}>−</button>
          {finalWindow && (
            <button type="button" onClick={() => { onView(fitted(of, finalWindow, hidden)); }}>Final window</button>
          )}
          <button
            type="button"
            title="Show the full range and every curve"
            disabled={whole && hidden.size === 0}
            // This disables the button, which would lose the focus.
            onClick={() => { reset(); canvas.current?.parentElement?.focus(); }}
          >
            Reset
          </button>
        </div>
      </div>
      <div
        className="canvas"
        role="group"
        tabIndex={0}
        aria-describedby={rangeId}
        aria-label={`${of.title}, chart. ${mode === "pan"
          ? "Arrow keys move the view, Home and End read values"
          : "Arrow keys inspect values, Pan makes them move the view"}, plus and minus zoom, zero resets.`}
        onKeyDown={key}
      >
        <canvas
          ref={canvas}
          className={mode}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => { drag.current = null; setSelection(null); }}
          onPointerLeave={() => { if (!drag.current) setReading((now) => (now?.held ? now : null)); }}
          onDoubleClick={reset}
        />
      </div>
      <div className="reading">
        <p className="readout" role="status">
          {x === null
            ? <span className="hint">{xs.length === 0 ? "No recorded value lies in this range." : HINT[mode]}</span>
            : (
              <>
                <span>{of.x.label} <b><Digits>{held ? exact(x) : rounded(x)}</Digits></b></span>
                {readings.map((r) => (
                  <span key={r.name}>
                    <svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill={r.colour} /></svg>{" "}
                    {r.name}{" "}
                    {r.y === null ? <span className="missing">{MISSING}</span>
                      : <b title={String(r.y)}><Digits>{held ? exact(r.y) : rounded(r.y, digits)}</Digits></b>}
                    {r.x !== x && <> at <Digits>{held ? exact(r.x) : rounded(r.x)}</Digits></>}
                  </span>
                ))}
              </>
            )}
        </p>
        {held && (
          <button type="button" onClick={() => { setReading(null); canvas.current?.parentElement?.focus(); }}>
            Clear reading
          </button>
        )}
      </div>
      <p id={rangeId} className="range"><Shown of={of} view={view} xs={xs} /></p>
      {of.notes.map((note) => <p key={note} className="plotnote">{note}</p>)}
    </div>
  );
}

/** The recorded positions in view, `xs`, and not the ends of the axis, which can lie between them. */
function Shown({ of, view, xs }: { of: PlotOf; view: View; xs: number[] }) {
  const [first, last] = useMemo(() => of.series.flatMap((s) => s.points).reduce<Range>(
    ([low, high], { x }) => [Math.min(low, x), Math.max(high, x)], [Infinity, -Infinity],
  ), [of]);
  const what = of.x.label === "Iteration" ? "iterations" : of.x.label;
  const range = (from: number, to: number) => <><Digits>{rounded(from)}</Digits> to <Digits>{rounded(to)}</Digits></>;
  const [low, high] = [xs[0], xs.at(-1)];
  const height = view.y === of.full.y ? null : ", but not its full height";
  return (
    <>
      Showing {low === undefined || high === undefined ? <>no recorded value, of {what} {range(first, last)}</>
        : low !== first || high !== last ? <>{what} {range(low, high)} of {range(first, last)}</>
        : height ? <>{what} {range(first, last)}{height}</>
        : <>the full range, {what} {range(first, last)}</>}.
      {of.window && <> Shaded: the assessed final window, iterations {range(...of.window)}.</>}
    </>
  );
}

const HINT = {
  zoom: "Point at the chart, or use the arrow keys, to read values. Click to keep them. Drag to zoom, double-click to reset.",
  pan: "Drag, or use the arrow keys, to move the chart. Click to read values. Double-click to reset.",
};

const inside = (p: Position, area: Box) =>
  p.x >= area.left && p.x <= area.right && p.y >= area.top && p.y <= area.bottom ? p : null;

function boxOf(a: Position, b: Position, area: Box): Box {
  const x = Math.min(Math.max(b.x, area.left), area.right);
  const y = Math.min(Math.max(b.y, area.top), area.bottom);
  return { left: Math.min(a.x, x), right: Math.max(a.x, x), top: Math.min(a.y, y), bottom: Math.max(a.y, y) };
}
