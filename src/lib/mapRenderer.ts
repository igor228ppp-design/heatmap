import { worldToMap, type Calibration } from "./mapCalibration";
import midtown from "./midtown.json";

export function drawDeadlockMap(
  ctx: CanvasRenderingContext2D,
  cal: Calibration,
  lines: boolean,
  markers: boolean,
) {
  ctx.save();
  const unit = cal.viewport / 720;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (lines)
    for (const route of midtown.lines) {
      ctx.beginPath();
      for (const [i, [x, y]] of route.points.entries()) {
        const [a, b] = worldToMap(cal, x, y);
        if (!i) ctx.moveTo(a, b);
        else ctx.lineTo(a, b);
      }
      ctx.lineWidth = 5 * unit;
      ctx.strokeStyle = "#070b11cc";
      ctx.stroke();
      ctx.lineWidth = 2.3 * unit;
      ctx.strokeStyle = route.color;
      ctx.globalAlpha = 0.88;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  if (markers) {
    const kinds = {
      shops: ["$", "#82e1cb"],
      teleporters: ["↔", "#cbb4ff"],
      soul_urn_pads: ["◆", "#ffce7e"],
      bridge_buffs: ["+", "#ff8981"],
    };
    for (const [kind, positions] of Object.entries(midtown.features)) {
      const [label, color] = kinds[kind as keyof typeof kinds];
      for (const [x, y] of positions) {
        const [a, b] = worldToMap(cal, x, y);
        ctx.beginPath();
        ctx.arc(a, b, Math.max(6, 9 * unit), 0, Math.PI * 2);
        ctx.fillStyle = "#10151c";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = color;
        ctx.font = "bold " + Math.max(10, 12 * unit) + "px sans-serif";
        ctx.fillText(label, a, b);
      }
    }
  }
  ctx.restore();
}
