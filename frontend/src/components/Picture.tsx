// SPDX-License-Identifier: Apache-2.0
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Region } from "../figures";

const MOST = 20;
const STEP = 1.5;
/** Enlargement, and the offset of the centre as a fraction of the visible frame. */
type View = { scale: number; x: number; y: number };
const WHOLE: View = { scale: 1, x: 0, y: 0 };

/** The width and height of the whole picture, as fractions of the frame that contains it. */
type Share = { x: number; y: number };
const FILLED: Share = { x: 1, y: 1 };

function shareOf(picture: { width: number; height: number }, frame: { width: number; height: number }): Share {
  const [x, y] = [frame.width / picture.width, frame.height / picture.height];
  if (!(x > 0 && y > 0 && Number.isFinite(x + y))) return FILLED;
  const fit = Math.min(x, y);
  return { x: fit / x, y: fit / y };
}
/** A side longer than the frame may move until its end shows. A shorter one stays in the middle. */
function held({ scale, x, y }: View, share: Share): View {
  const keep = (v: number, side: number) => {
    const most = Math.max(scale * side - 1, 0) / 2;
    return Math.min(Math.max(v, -most), most);
  };
  return scale <= 1 ? WHOLE : { scale, x: keep(x, share.x), y: keep(y, share.y) };
}
/** Zoom so that the point at (px, py), measured from the frame's centre, stays in place. */
function scaled(view: View, share: Share, factor: number, px = 0, py = 0): View {
  const scale = Math.min(Math.max(view.scale * factor, 1), MOST);
  const k = scale / view.scale;
  return held({ scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k }, share);
}

export function Picture({ blob, alt, legend, large }: {
  blob: Blob;
  alt: string;
  legend: Region | null;
  large: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const [wanted, setWanted] = useState(WHOLE);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [loaded, setLoaded] = useState<HTMLImageElement | null>(null);
  const share = useMemo(
    () => loaded ? shareOf({ width: loaded.naturalWidth, height: loaded.naturalHeight }, frame) : FILLED,
    [loaded, frame],
  );
  // Held again whenever the frame changes. Every move starts from what is seen.
  const view = held(wanted, share);
  const change = useCallback((next: (view: View) => View) => {
    setWanted((v) => held(next(held(v, share)), share));
  }, [share]);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);
  const show = useCallback((element: HTMLImageElement) => {
    const url = URL.createObjectURL(blob);
    element.src = url;
    return () => { URL.revokeObjectURL(url); };
  }, [blob]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    // Not a React handler, because those cannot stop the page from scrolling too.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const px = (event.clientX - box.left) / box.width - 0.5;
      const py = (event.clientY - box.top) / box.height - 0.5;
      change((v) => scaled(v, share, event.deltaY < 0 ? STEP : 1 / STEP, px, py));
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { element.removeEventListener("wheel", wheel); };
  }, [large, broken, share, change]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = element.getBoundingClientRect();
      setFrame({ width, height });
    });
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [large, broken]);

  if (broken) return <p className="error" role="alert">The file is intact but could not be displayed.</p>;
  const image = (
    <img
      ref={show}
      alt={alt}
      draggable={false}
      style={large ? { transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.scale})` } : undefined}
      onLoad={(event) => { setLoaded(event.currentTarget); }}
      onError={() => { setBroken(true); }}
    />
  );
  if (!large) return image;

  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, view };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    const box = event.currentTarget.getBoundingClientRect();
    change(() => ({
      ...from.view,
      x: from.view.x + (event.clientX - from.x) / box.width,
      y: from.view.y + (event.clientY - from.y) / box.height,
    }));
  };
  const enlarge = (v: View) => scaled(v, share, STEP);
  const reduce = (v: View) => scaled(v, share, 1 / STEP);
  const shift = (x: number, y: number) => { change((v) => ({ ...v, x: v.x + x, y: v.y + y })); };
  const key = (event: KeyboardEvent) => {
    const actions: Record<string, () => void> = {
      "+": () => { change(enlarge); },
      "=": () => { change(enlarge); },
      "-": () => { change(reduce); },
      "0": () => { setWanted(WHOLE); },
      ArrowLeft: () => { shift(0.1, 0); },
      ArrowRight: () => { shift(-0.1, 0); },
      ArrowUp: () => { shift(0, 0.1); },
      ArrowDown: () => { shift(0, -0.1); },
    };
    const action = actions[event.key];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    action();
  };
  return (
    <div className="picture">
      <div className="plotbar">
        <span className="hint">Scroll or use + and − to zoom. Drag or use the arrow keys to move.</span>
        <div className="tools" role="group" aria-label="View">
          <button type="button" aria-label="Zoom in" onClick={() => { change(enlarge); }}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => { change(reduce); }}>−</button>
          <output aria-label="Enlargement">{Math.round(view.scale * 100)}%</output>
          <button type="button" disabled={view.scale === 1} onClick={() => { setWanted(WHOLE); }}>Reset</button>
        </div>
      </div>
      <div
        ref={stage}
        className={view.scale > 1 ? "stage zoomed" : "stage"}
        role="group"
        aria-label={`${alt}, zoomable picture`}
        tabIndex={0}
        onKeyDown={key}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onDoubleClick={() => { setWanted(WHOLE); }}
      >
        {image}
        {legend && loaded && view.scale > 1 && <Legend of={loaded} region={legend} />}
      </div>
    </div>
  );
}

/** The figure's own colour scale, copied from the same picture, for when it is out of view. */
function Legend({ of, region }: { of: HTMLImageElement; region: Region }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, height] = [of.naturalWidth, of.naturalHeight];
  const [w, h] = [(region.right - region.left) * width, (region.bottom - region.top) * height];
  useEffect(() => {
    canvas.current?.getContext("2d")
      ?.drawImage(of, region.left * width, region.top * height, w, h, 0, 0, w, h);
  }, [of, region, width, height, w, h]);
  return <canvas ref={canvas} className="scale" width={w} height={h} role="img" aria-label="Colour scale of this figure" />;
}
