// SPDX-License-Identifier: Apache-2.0
import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";

import { type Box, draw, type Drawing } from "../chartjs";
import { rounded } from "../format";
import { drawable, fitted, type Plot as PlotOf } from "../plots";
import { digitsFor, nearest, pan, valueAt, type View, zoom } from "../view";
import { Digits } from "./ui";

type Position = { x: number; y: number };
type Drag = { from: Position; view: View; area: Box };
const SMALL = 8; // Pixels. A shorter drag is a click, or has no height or width of its own.
const STEP = 1.5;

export function Plot({ of, view, onView, synthetic, large }: {
  of: PlotOf;
  view: View;
  onView: (view: View) => void;
  synthetic: boolean;
  large: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Drawing>(null);
  const drag = useRef<Drag>(null);
  const [mode, setMode] = useState<"zoom" | "pan">("zoom");
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [at, setAt] = useState<number | null>(null);
  const [selection, setSelection] = useState<Box | null>(null);

  const xs = useMemo(
    () => [...new Set(of.series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b),
    [of],
  );
  const columns = useMemo(() => of.series.map((s) => s.points.map((p) => p.x)), [of]);
  const x = at === null ? null : xs[at] ?? null;
  const digits = of.y.log ? 6 : digitsFor(view.y);
  const readings = useMemo(() => x === null ? [] : of.series.flatMap((s, i) => {
    const point = s.points[nearest(columns[i] ?? [], x)];
    return point && !hidden.has(s.name) ? [{ name: s.name, colour: s.colour, ...point }] : [];
  }), [of, columns, x, hidden]);

  useEffect(() => {
    if (!canvas.current) return;
    const created = draw(canvas.current, of, synthetic);
    drawing.current = created;
    return () => { created.destroy(); };
  }, [of, synthetic]);
  useEffect(() => { drawing.current?.show(view, hidden); }, [of, synthetic, view, hidden]);
  useEffect(() => {
    const points = readings.filter((r) => drawable(r.y, of.y));
    drawing.current?.overlay({ cursor: x === null ? null : { x, points }, selection });
  }, [of, synthetic, x, readings, selection]);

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

  const inspect = (position: Position, area: Box) => {
    setAt(nearest(xs, valueAt(view.x, fraction(position, area).x, of.x.log)));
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
      if (area && inside(position, area)) inspect(position, area);
      else setAt(null);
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
    if (!active || mode === "pan") return;
    const { from, area } = active;
    const box = boxOf(from, locate(event), area);
    if (box.right - box.left < SMALL) { inspect(from, area); return; }
    const [a, b] = [fraction({ x: box.left, y: box.bottom }, area), fraction({ x: box.right, y: box.top }, area)];
    const range: View["x"] = [valueAt(view.x, a.x, of.x.log), valueAt(view.x, b.x, of.x.log)];
    // A sideways drag chooses a range only, so the height follows the data in it.
    if (box.bottom - box.top < 2 * SMALL) { onView(fitted(of, range)); return; }
    const [low, high] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    onView({ x: range, y: [valueAt(view.y, low, of.y.log), valueAt(view.y, high, of.y.log)] });
  };

  const key = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return;
    const visible = [nearest(xs, view.x[0]), nearest(xs, view.x[1])] as const;
    const step = event.shiftKey ? 25 : 1;
    const go = (index: number) => { setAt(Math.min(Math.max(index, visible[0]), visible[1])); };
    const actions: Record<string, () => void> = {
      ArrowRight: () => { go(at === null ? visible[0] : at + step); },
      ArrowLeft: () => { go(at === null ? visible[1] : at - step); },
      Home: () => { go(visible[0]); },
      End: () => { go(visible[1]); },
      "+": () => { onView(scaled(STEP, { x: 0.5, y: 0.5 })); },
      "=": () => { onView(scaled(STEP, { x: 0.5, y: 0.5 })); },
      "-": () => { onView(scaled(1 / STEP, { x: 0.5, y: 0.5 })); },
      "0": () => { onView(of.full); },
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
                setHidden(next);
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
            <button type="button" onClick={() => { onView(fitted(of, finalWindow)); }}>Final window</button>
          )}
          <button type="button" disabled={view === of.full} onClick={() => { onView(of.full); }}>Reset</button>
        </div>
      </div>
      <div
        className="canvas"
        role="group"
        tabIndex={0}
        aria-label={`${of.title}, chart. Arrow keys inspect values, plus and minus zoom, zero resets.`}
        onKeyDown={key}
      >
        <canvas
          ref={canvas}
          className={mode}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => { drag.current = null; setSelection(null); }}
          onPointerLeave={() => { if (!drag.current) setAt(null); }}
          onDoubleClick={() => { onView(of.full); }}
        />
      </div>
      <p className="readout" role="status">
        {x === null
          ? <span className="hint">Point at the chart, or use the arrow keys, to read values. Drag to zoom, double-click to reset.</span>
          : (
            <>
              <span>{of.x.label} <b><Digits>{rounded(x)}</Digits></b></span>
              {readings.map((r) => (
                <span key={r.name}>
                  <svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4.5" fill={r.colour} /></svg>{" "}
                  {r.name} <b title={String(r.y)}><Digits>{rounded(r.y, digits)}</Digits></b>
                  {r.x !== x && <> at <Digits>{rounded(r.x)}</Digits></>}
                </span>
              ))}
            </>
          )}
      </p>
      {of.notes.map((note) => <p key={note} className="plotnote">{note}</p>)}
    </div>
  );
}

const inside = (p: Position, area: Box) =>
  p.x >= area.left && p.x <= area.right && p.y >= area.top && p.y <= area.bottom ? p : null;

function boxOf(a: Position, b: Position, area: Box): Box {
  const x = Math.min(Math.max(b.x, area.left), area.right);
  const y = Math.min(Math.max(b.y, area.top), area.bottom);
  return { left: Math.min(a.x, x), right: Math.max(a.x, x), top: Math.min(a.y, y), bottom: Math.max(a.y, y) };
}
