// SPDX-License-Identifier: Apache-2.0
// The only file that knows the chart library. It draws; `Plot` decides what is visible.
import {
  Chart,
  type ChartConfiguration,
  LinearScale,
  LineController,
  LineElement,
  LogarithmicScale,
  PointElement,
  type Scale,
} from "chart.js";

import { drawable, isolated, type Plot, type Point } from "./plots";
import type { View } from "./view";

Chart.register(LineController, LineElement, PointElement, LinearScale, LogarithmicScale);

const INK = "#17222e";
const MUTED = "#526171";
const WARN = "#7a4a00";
const SHADE = "rgba(82, 97, 113, .18)"; // Lets the grid through.
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, system-ui, sans-serif';

export type Box = { left: number; top: number; right: number; bottom: number };
/** Drawn over the curves. Changes with the pointer, so it is kept apart from the plot. */
export type Overlay = {
  cursor: { x: number; points: (Point & { colour: string })[] } | null;
  selection: Box | null;
};
export type Drawing = {
  /** The frame of the plot, in CSS pixels of the canvas. */
  area: () => Box | null;
  show: (view: View, hidden: ReadonlySet<string>) => void;
  overlay: (overlay: Overlay) => void;
  destroy: () => void;
};

/** Short, but with every digit that tells one tick from the next. */
export function tick(value: number): string {
  const size = Math.abs(value);
  const text = size !== 0 && (size < 1e-3 || size >= 1e7)
    ? Number(value.toPrecision(12)).toExponential()
    : String(Number(value.toPrecision(12)));
  return text.replaceAll("-", "−").replace("e+", "e");
}

/**
 * Over several decades only the powers of ten are labelled. The library adds a tick at each
 * end of the axis, which is kept only if it is a round number.
 */
export function logTick(value: number, [low, high]: [number, number]): string | null {
  if (high / low > 50 && !/^1e|^10*$|^0\.0*1$/.test(String(value))) return null;
  if ((value === low || value === high) && Number(value.toPrecision(3)) !== value) return null;
  return Number(value.toPrecision(12)).toExponential().replace("e+", "e").replace("-", "−");
}

export function draw(canvas: HTMLCanvasElement, plot: Plot, synthetic: boolean): Drawing {
  let overlay: Overlay = { cursor: null, selection: null };
  const scale = (axis: Plot["x"], range: View["x"]) => ({
    type: axis.log ? ("logarithmic" as const) : ("linear" as const),
    min: range[0],
    max: range[1],
    reverse: axis.reversed ?? false,
    title: { display: true, text: axis.label, color: INK, font: { size: 13, weight: "bold" as const, family: FONT } },
    border: { color: INK },
    grid: { color: "#e3e9ef", tickColor: INK, tickLength: 5 },
    ticks: {
      color: INK,
      font: { size: 12, family: FONT },
      includeBounds: false,
      maxRotation: 0,
      autoSkipPadding: 14,
      callback(this: Scale, value: string | number) {
        const number = Number(value);
        return axis.log ? logTick(number, [this.min, this.max]) : tick(number);
      },
    },
  });
  const config: ChartConfiguration<"line", Point[]> = {
    type: "line",
    data: {
      datasets: plot.series.map((s, i) => ({
        label: s.name,
        // The library draws the lowest last. Curves can coincide, as both surfaces do at 0 degrees,
        // and a dashed one drawn over a solid one leaves both visible.
        order: -i,
        data: s.points.map(({ x, y }) => ({ x, y: drawable(y, plot.y) ? y : NaN })),
        borderColor: s.colour,
        borderDash: s.dash,
        borderWidth: 2,
        pointRadius: isolated(s.points, plot.y).map((alone) => (alone ? 3 : 0)),
        pointBackgroundColor: s.colour,
        tension: 0,
        spanGaps: false,
      })),
    },
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      events: [],
      layout: { padding: { top: 8, right: 14 } },
      scales: { x: scale(plot.x, plot.full.x), y: scale(plot.y, plot.full.y) },
    },
    plugins: [{
      id: "overlay",
      beforeDatasetsDraw({ ctx, chartArea: area, scales: { x } }) {
        if (!x || !plot.window) return;
        const [from, to] = plot.window.map((at) => Math.min(Math.max(x.getPixelForValue(at), area.left), area.right));
        if (from === undefined || to === undefined || from >= to) return;
        ctx.save();
        ctx.fillStyle = SHADE;
        ctx.fillRect(from, area.top, to - from, area.bottom - area.top);
        ctx.restore();
      },
      afterDatasetsDraw(chart) {
        const { ctx, chartArea: area, scales: { x, y } } = chart;
        if (!x || !y) return;
        ctx.save();
        ctx.font = `600 12px ${FONT}`;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1;
        ctx.strokeRect(area.left, area.top, area.width, area.height);
        ctx.beginPath();
        ctx.rect(area.left, area.top, area.width, area.height);
        ctx.clip();
        if (synthetic) {
          ctx.fillStyle = "rgba(122, 74, 0, .28)";
          ctx.textAlign = "center";
          ctx.font = `700 26px ${FONT}`;
          ctx.fillText("SYNTHETIC, NOT CFD", (area.left + area.right) / 2, (area.top + area.bottom) / 2);
          ctx.font = `600 12px ${FONT}`;
        }
        for (const guide of plot.guides) {
          const at = y.getPixelForValue(guide.y);
          ctx.strokeStyle = MUTED;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(area.left, at);
          ctx.lineTo(area.right, at);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = INK;
          ctx.textAlign = "right";
          ctx.fillText(guide.label, area.right - 8, at - 6);
        }
        const labels: Point[] = [];
        for (const marker of plot.markers) {
          const [px, py] = [x.getPixelForValue(marker.x), y.getPixelForValue(marker.y)];
          if (px < area.left || px > area.right || py < area.top || py > area.bottom) continue;
          ctx.strokeStyle = WARN;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(px, py, 8, 0, 2 * Math.PI);
          ctx.stroke();
          const left = px > area.right - 180;
          ctx.textAlign = left ? "right" : "left";
          const tx = px + (left ? -14 : 14);
          let ty = Math.max(py + 4, area.top + 14);
          // Two runs can have the same warning at the same place.
          while (labels.some((l) => Math.abs(l.x - tx) < 200 && Math.abs(l.y - ty) < 16)) ty += 16;
          labels.push({ x: tx, y: ty });
          ctx.lineWidth = 4;
          ctx.strokeStyle = "#fff";
          ctx.strokeText(marker.label, tx, ty);
          ctx.fillStyle = WARN;
          ctx.fillText(marker.label, tx, ty);
        }
        if (overlay.cursor) {
          const px = x.getPixelForValue(overlay.cursor.x);
          ctx.strokeStyle = MUTED;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, area.top);
          ctx.lineTo(px, area.bottom);
          ctx.stroke();
          for (const point of overlay.cursor.points) {
            ctx.beginPath();
            ctx.arc(x.getPixelForValue(point.x), y.getPixelForValue(point.y), 4.5, 0, 2 * Math.PI);
            ctx.fillStyle = point.colour;
            ctx.fill();
            ctx.strokeStyle = "#fff";
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
        if (overlay.selection) {
          const { left, top, right, bottom } = overlay.selection;
          ctx.fillStyle = "rgba(11, 110, 105, .12)";
          ctx.strokeStyle = "#0b6e69";
          ctx.lineWidth = 1;
          ctx.fillRect(left, top, right - left, bottom - top);
          ctx.strokeRect(left, top, right - left, bottom - top);
        }
        ctx.restore();
      },
    }],
  };
  const chart = new Chart(canvas, config);
  return {
    area: () => chart.chartArea,
    show(view, hidden) {
      const { x, y } = chart.options.scales ?? {};
      if (!x || !y) return;
      [x.min, x.max] = view.x;
      [y.min, y.max] = view.y;
      plot.series.forEach((s, i) => { chart.setDatasetVisibility(i, !hidden.has(s.name)); });
      chart.update("none");
    },
    overlay(next) {
      overlay = next;
      chart.draw();
    },
    destroy() { chart.destroy(); },
  };
}
