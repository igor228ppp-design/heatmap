import midtown from "./midtown.json";
export type WorldBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};
export type Calibration = {
  scale: number;
  offsetX: number;
  offsetY: number;
  minX: number;
  maxY: number;
  viewport: number;
};
export const radius = midtown.radius;
export const WORLD_VIEW = {
  minX: -radius,
  maxX: radius,
  minY: -radius,
  maxY: radius,
};
export const layers = {
  mid: "Midtown",
  mid_tunnels: "Центральные тоннели",
  rat_tunnels: "Нижние тоннели",
  minimap: "Старая карта",
};
export type Layer = keyof typeof layers;
export function isInsideMap(x: number, y: number) {
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Math.abs(x) <= radius &&
    Math.abs(y) <= radius
  );
}
export function calibrate(
  viewport: number,
  bounds: WorldBounds = WORLD_VIEW,
): Calibration {
  const width = bounds.maxX - bounds.minX,
    height = bounds.maxY - bounds.minY;
  const scale = viewport / Math.max(width, height);
  return {
    scale,
    viewport,
    minX: bounds.minX,
    maxY: bounds.maxY,
    offsetX: (viewport - width * scale) / 2,
    offsetY: (viewport - height * scale) / 2,
  };
}
export function worldToMap(
  c: Calibration,
  x: number,
  y: number,
): [number, number] {
  return [
    (x - c.minX) * c.scale + c.offsetX,
    (c.maxY - y) * c.scale + c.offsetY,
  ];
}
