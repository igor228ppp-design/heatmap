"use client";

import { useEffect, useRef, useState } from "react";
import { calibrate, isInsideMap, worldToMap, type Calibration, MINIMAP_IMAGE } from "@/lib/mapCalibration";
import { drawDeadlockMap } from "@/lib/mapRenderer";

/** Typed column store for movement samples — built once per parsed demo. */
export interface HeatPoints {
  count: number;
  t: Float32Array;
  x: Float32Array;
  y: Float32Array;
  playerId: Int32Array;
  team: Uint8Array;
}

export type ViewMode = "heat" | "trails" | "both";

const GRID = 512;

/** break a trail when the player was gone longer than this (death/respawn) */
const TRAIL_GAP_SECONDS = 4.5;
/** break a trail on impossible jumps (respawn teleport), world units per sample */
const TRAIL_JUMP_UNITS = 3800;

const LUT_STOPS: Array<[number, [number, number, number]]> = [
  [0.0, [10, 16, 40]],
  [0.18, [30, 58, 178]],
  [0.38, [124, 58, 237]],
  [0.62, [245, 158, 11]],
  [0.85, [255, 214, 128]],
  [1.0, [255, 248, 220]],
];

const LUT = (() => {
  const table = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const f = i / 255;
    let s = 0;
    while (s < LUT_STOPS.length - 2 && f > LUT_STOPS[s + 1][0]) s++;
    const [f0, c0] = LUT_STOPS[s];
    const [f1, c1] = LUT_STOPS[s + 1];
    const k = Math.min(1, Math.max(0, (f - f0) / (f1 - f0)));
    const eased = k * k * (3 - 2 * k);
    table[i * 4] = Math.round(c0[0] + (c1[0] - c0[0]) * eased);
    table[i * 4 + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * eased);
    table[i * 4 + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * eased);
    table[i * 4 + 3] = 255;
  }
  return table;
})();

interface Props {
  points: HeatPoints;
  allowedPlayers: ReadonlyMap<number, boolean>;
  allowedTeams: ReadonlySet<number>;
  timeRange: [number, number];
  mode: ViewMode;
  colorForPlayer: (playerId: number) => string;
  showSchematic?: boolean;
}

export default function HeatmapCanvas({
  points,
  allowedPlayers,
  allowedTeams,
  timeRange,
  mode,
  colorForPlayer,
  showSchematic = false,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapCanvasRef = useRef<HTMLCanvasElement>(null);
  const dataCanvasRef = useRef<HTMLCanvasElement>(null);

  const [mapImage, setMapImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    const img = new Image();
    img.src = MINIMAP_IMAGE.src;
    img.onload = () => setMapImage(img);
    img.onerror = () => console.error("Failed to load map image from", MINIMAP_IMAGE.src);
  }, []);

  const draw = () => {
    const container = containerRef.current;
    const mapCanvas = mapCanvasRef.current;
    const dataCanvas = dataCanvasRef.current;
    if (!container || !mapCanvas || !dataCanvas) return;

    const viewport = Math.max(280, Math.min(container.clientWidth, container.clientHeight, 1200));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (const canvas of [mapCanvas, dataCanvas]) {
      canvas.width = Math.round(viewport * dpr);
      canvas.height = Math.round(viewport * dpr);
      canvas.style.width = `${viewport}px`;
      canvas.style.height = `${viewport}px`;
    }

    const cal: Calibration = calibrate(viewport);

    // ---------------- layer 1: background image + schematic ----------------
    {
      const ctx = mapCanvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, viewport, viewport);

      if (mapImage) {
        ctx.drawImage(mapImage, 0, 0, viewport, viewport);
      } else if (!showSchematic) {
        // Simple dark background while loading if schematic is off
        ctx.fillStyle = "#06080c";
        ctx.fillRect(0, 0, viewport, viewport);
      }

      if (showSchematic || !mapImage) {
        ctx.globalAlpha = mapImage ? 0.45 : 1.0;
        drawDeadlockMap(ctx, cal);
        ctx.globalAlpha = 1.0;
      }
    }

    // ---------------- layer 2: data ----------------
    const ctx = dataCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, dataCanvas.width, dataCanvas.height);

    const [tMin, tMax] = timeRange;

    const visible = (i: number) =>
      points.t[i] >= tMin &&
      points.t[i] <= tMax &&
      allowedTeams.has(points.team[i]) &&
      allowedPlayers.get(points.playerId[i]) !== false &&
      isInsideMap(points.x[i], points.y[i]);

    if (mode === "heat" || mode === "both") {
      drawHeat(ctx, dataCanvas, cal, points, visible, mode === "both" ? 0.75 : 1);
    }

    if (mode === "trails" || mode === "both") {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawTrails(ctx, cal, points, visible, colorForPlayer, tMin, tMax);
    }

    // vignette
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const vg = ctx.createRadialGradient(viewport / 2, viewport / 2, viewport * 0.44, viewport / 2, viewport / 2, viewport * 0.76);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(4,6,10,0.5)");
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, viewport, viewport);
  };

  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    drawRef.current();
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => drawRef.current());
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="relative grid h-full w-full place-items-center overflow-hidden">
      <div className="relative">
        <canvas ref={mapCanvasRef} className="absolute inset-0" />
        <canvas ref={dataCanvasRef} className="relative" />
        <div className="pointer-events-none absolute -inset-3">
          <span className="absolute left-0 top-0 h-5 w-5 border-l-2 border-t-2 border-amber-400/70" />
          <span className="absolute right-0 top-0 h-5 w-5 border-r-2 border-t-2 border-amber-400/70" />
          <span className="absolute bottom-0 left-0 h-5 w-5 border-b-2 border-l-2 border-amber-400/70" />
          <span className="absolute bottom-0 right-0 h-5 w-5 border-b-2 border-r-2 border-amber-400/70" />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- heat layer ------------------------------- */

function drawHeat(
  ctx: CanvasRenderingContext2D,
  target: HTMLCanvasElement,
  cal: Calibration,
  points: HeatPoints,
  visible: (i: number) => boolean,
  alpha: number
) {
  const acc = document.createElement("canvas");
  acc.width = GRID;
  acc.height = GRID;
  const actx = acc.getContext("2d", { willReadFrequently: true });
  if (!actx) return;

  const toGrid = GRID / cal.viewport;
  const radius = Math.max(GRID * 0.014, 4);
  actx.globalCompositeOperation = "lighter";

  const gradient = actx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, "rgba(255,255,255,0.32)");
  gradient.addColorStop(0.55, "rgba(255,255,255,0.12)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");

  for (let i = 0; i < points.count; i++) {
    if (!visible(i)) continue;
    const [mx, my] = worldToMap(cal, points.x[i], points.y[i]);
    const gx = mx * toGrid;
    const gy = my * toGrid;
    if (gx < -radius || gy < -radius || gx > GRID + radius || gy > GRID + radius) continue;

    actx.save();
    actx.translate(gx, gy);
    actx.fillStyle = gradient;
    actx.fillRect(-radius, -radius, radius * 2, radius * 2);
    actx.restore();
  }

  const src = actx.getImageData(0, 0, GRID, GRID);
  const sd = src.data;

  let maxA = 0;
  for (let i = 3; i < sd.length; i += 4) if (sd[i] > maxA) maxA = sd[i];
  const norm = maxA > 24 ? 1 / Math.sqrt(maxA / 96) : 0;

  const out = actx.createImageData(GRID, GRID);
  const od = out.data;
  for (let i = 0; i < sd.length; i += 4) {
    const a = sd[i + 3];
    if (a === 0 || norm === 0) continue;
    const f = Math.min(255, Math.round(Math.pow(a / 255, 0.5) * norm * 255));
    const li = f * 4;
    od[i] = LUT[li];
    od[i + 1] = LUT[li + 1];
    od[i + 2] = LUT[li + 2];
    od[i + 3] = Math.min(255, Math.round((40 + f * 0.85) * alpha));
  }
  actx.putImageData(out, 0, 0);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(acc, 0, 0, GRID, GRID, 0, 0, target.width, target.height);
}

/* ------------------------------ trails layer ------------------------------ */

interface Segment {
  playerId: number;
  pts: Array<[number, number, number]>; // map x, map y, time
}

/** Splits each player's visible samples into continuous, smooth-able runs. */
function buildSegments(
  cal: Calibration,
  points: HeatPoints,
  visible: (i: number) => boolean
): Segment[] {
  const byPlayer = new Map<number, Array<[number, number, number]>>();

  for (let i = 0; i < points.count; i++) {
    if (!visible(i)) continue;
    const id = points.playerId[i];
    let list = byPlayer.get(id);
    if (!list) {
      list = [];
      byPlayer.set(id, list);
    }
    list.push([points.x[i], points.y[i], points.t[i]]);
  }

  const segments: Segment[] = [];

  for (const [playerId, raw] of byPlayer) {
    raw.sort((a, b) => a[2] - b[2]);

    let current: Array<[number, number, number]> = [];

    for (let i = 0; i < raw.length; i++) {
      const [wx, wy, t] = raw[i];

      if (i > 0) {
        const [px, py, pt] = raw[i - 1];
        const dt = t - pt;
        const dist = Math.hypot(wx - px, wy - py);
        if (dt > TRAIL_GAP_SECONDS || dist > TRAIL_JUMP_UNITS) {
          if (current.length > 1) segments.push({ playerId, pts: current });
          current = [];
        }
      }

      const [mx, my] = worldToMap(cal, wx, wy);
      current.push([mx, my, t]);
    }

    if (current.length > 1) segments.push({ playerId, pts: current });
  }

  return segments;
}

/**
 * Strokes a Catmull-Rom spline through the points, so 1 Hz samples read as a
 * smooth, continuous route instead of a dotted zig-zag.
 */
function strokeSmooth(ctx: CanvasRenderingContext2D, pts: Array<[number, number, number]>, from: number, to: number) {
  ctx.beginPath();
  ctx.moveTo(pts[from][0], pts[from][1]);

  for (let i = from; i < to; i++) {
    const p0 = pts[Math.max(i - 1, 0)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(i + 2, pts.length - 1)];

    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;

    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1]);
  }

  ctx.stroke();
}

function drawTrails(
  ctx: CanvasRenderingContext2D,
  cal: Calibration,
  points: HeatPoints,
  visible: (i: number) => boolean,
  colorForPlayer: (playerId: number) => string,
  tMin: number,
  tMax: number
) {
  const segments = buildSegments(cal, points, visible);
  if (segments.length === 0) return;

  const playerCount = new Set(segments.map((s) => s.playerId)).size;
  const baseWidth = playerCount <= 2 ? 2.6 : playerCount <= 5 ? 1.9 : 1.4;

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

// pass 1 — soft glow underlay
  ctx.globalCompositeOperation = "lighter";
  for (const seg of segments) {
    ctx.strokeStyle = colorForPlayer(seg.playerId);
    ctx.globalAlpha = 0.001; // Тонкое свечение
    ctx.lineWidth = baseWidth * 4;
    strokeSmooth(ctx, seg.pts, 0, seg.pts.length - 1);
  }
  // pass 2 — the route itself, brightening with time so direction is readable
  const span = Math.max(tMax - tMin, 1e-6);
  for (const seg of segments) {
    const color = colorForPlayer(seg.playerId);
    ctx.strokeStyle = color;
    ctx.lineWidth = baseWidth;
    const chunk = Math.max(1, Math.floor(seg.pts.length / 26));
    for (let i = 0; i < seg.pts.length - 1; i += chunk) {
      const to = Math.min(i + chunk, seg.pts.length - 1);
      const frac = (seg.pts[to][2] - tMin) / span;
      // Диапазон прозрачности: 0.1 (старое) -> 0.5 (новое)
      ctx.globalAlpha = 0.12 + Math.min(Math.max(frac, 0), 1) * 0.45;
      strokeSmooth(ctx, seg.pts, i, to);
    }
  }

  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;

  // endpoint markers: hollow = route start, filled + ring = latest position
  const lastByPlayer = new Map<number, Segment>();
  const firstByPlayer = new Map<number, Segment>();
  for (const seg of segments) {
    if (!firstByPlayer.has(seg.playerId)) firstByPlayer.set(seg.playerId, seg);
    lastByPlayer.set(seg.playerId, seg);
  }

  for (const [playerId, seg] of firstByPlayer) {
    const [x, y] = seg.pts[0];
    ctx.beginPath();
    ctx.arc(x, y, baseWidth * 1.7, 0, Math.PI * 2);
    ctx.strokeStyle = colorForPlayer(playerId);
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.85;
    ctx.stroke();
  }

  for (const [playerId, seg] of lastByPlayer) {
    const [x, y] = seg.pts[seg.pts.length - 1];
    const color = colorForPlayer(playerId);
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(x, y, baseWidth * 1.9, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, baseWidth * 3.4, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
}
