import {
  BASES,
  LANE_OFFSETS_AT_MID,
  footprintHalfWidthAt,
  footprintPolygon,
  worldToMap,
  type Calibration,
} from "@/lib/mapCalibration";

/**
 * Draws the dl_midtown schematic (footprint, 4 lanes, cross streets, bases,
 * mid pit) directly in world coordinates through the shared calibration, so
 * the map and the parsed positions can never drift apart.
 */

const AMBER = "#f8b73c";
const SAPPHIRE = "#3fb8f0";

/** A lane path: from the north base to the south base through its mid offset. */
function lanePoints(midOffset: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const steps = 48;

  for (let i = 0; i <= steps; i++) {
    const y = BASES.north.y - (i / steps) * (BASES.north.y - BASES.south.y);
    // Lanes converge to the bases and bow out to their mid offset.
    const openness = Math.pow(Math.cos((y / BASES.north.y) * (Math.PI / 2)), 0.85);
    const halfWidth = footprintHalfWidthAt(y);
    const x = Math.sign(midOffset) * Math.min(Math.abs(midOffset) * openness, Math.max(halfWidth - 420, 0));
    pts.push([x, y]);
  }

  return pts;
}

function tracePath(ctx: CanvasRenderingContext2D, cal: Calibration, pts: Array<[number, number]>, close = false) {
  ctx.beginPath();
  pts.forEach(([wx, wy], i) => {
    const [px, py] = worldToMap(cal, wx, wy);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  if (close) ctx.closePath();
}

export function drawDeadlockMap(ctx: CanvasRenderingContext2D, cal: Calibration) {
  const v = cal.viewport;
  const u = cal.scale; // world unit → px

  ctx.save();

  // backdrop
  ctx.fillStyle = "#06080c";
  ctx.fillRect(0, 0, v, v);

  const outline = footprintPolygon();

  // playable area fill
  tracePath(ctx, cal, outline, true);
  const [cxPx, cyPx] = worldToMap(cal, 0, 0);
  const areaGrad = ctx.createRadialGradient(cxPx, cyPx, u * 800, cxPx, cyPx, u * 11000);
  areaGrad.addColorStop(0, "#141c28");
  areaGrad.addColorStop(1, "#0b1018");
  ctx.fillStyle = areaGrad;
  ctx.fill();

  // clip everything else to the playable area
  ctx.save();
  tracePath(ctx, cal, outline, true);
  ctx.clip();

  // city blocks: diagonal street grid (the map is a 45°-rotated square)
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.045)";
  const stepWorld = 1300;
  for (let d = -22000; d <= 22000; d += stepWorld) {
    for (const sign of [1, -1]) {
      ctx.beginPath();
      const a = worldToMap(cal, -12000, sign * (-12000) + d);
      const b = worldToMap(cal, 12000, sign * 12000 + d);
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
  }

  // lanes
  for (const offset of LANE_OFFSETS_AT_MID) {
    const pts = lanePoints(offset);

    // wide soft bed
    tracePath(ctx, cal, pts);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(u * 760, 5);
    ctx.strokeStyle = "rgba(148,178,214,0.10)";
    ctx.stroke();

    // inner path
    tracePath(ctx, cal, pts);
    ctx.lineWidth = Math.max(u * 300, 2);
    ctx.strokeStyle = "rgba(180,206,236,0.20)";
    ctx.stroke();
  }

  // mid cross street connecting the lanes
  ctx.beginPath();
  {
    const a = worldToMap(cal, -8300, 0);
    const b = worldToMap(cal, 8300, 0);
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
  }
  ctx.lineWidth = Math.max(u * 260, 1.5);
  ctx.strokeStyle = "rgba(148,178,214,0.14)";
  ctx.stroke();

  // mid pit
  {
    const [px, py] = worldToMap(cal, 0, 0);
    const r = Math.max(u * 900, 6);
    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, "rgba(168,85,247,0.30)");
    g.addColorStop(1, "rgba(168,85,247,0)");
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, Math.max(u * 520, 3), 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(196,140,255,0.45)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // bases
  for (const base of [BASES.north, BASES.south]) {
    const [px, py] = worldToMap(cal, base.x, base.y);
    const color = base.team === 2 ? AMBER : SAPPHIRE;
    const r = Math.max(u * 1250, 8);

    const g = ctx.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, `${color}55`);
    g.addColorStop(1, `${color}00`);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(px, py, Math.max(u * 620, 4), 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.restore(); // unclip

  // outline stroke
  tracePath(ctx, cal, outline, true);
  ctx.strokeStyle = "rgba(160,190,225,0.35)";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // labels
  ctx.font = `600 ${Math.max(9, Math.round(v * 0.0125))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = "center";

  const label = (text: string, wx: number, wy: number, color: string, dy = 0) => {
    const [px, py] = worldToMap(cal, wx, wy);
    ctx.fillStyle = color;
    ctx.fillText(text, px, py + dy);
  };

  label("SAPPHIRE BASE", 0, BASES.north.y, "rgba(120,200,240,0.85)", -Math.max(u * 1500, 14));
  label("AMBER BASE", 0, BASES.south.y, "rgba(248,183,60,0.85)", Math.max(u * 1800, 20));
  label("MID", 0, 0, "rgba(196,140,255,0.7)", -Math.max(u * 1150, 12));

  ctx.textAlign = "left";
  ctx.restore();
}
