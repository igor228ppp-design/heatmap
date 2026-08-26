/**
 * World → map pixel calibration for Deadlock (dl_midtown).
 *
 * This is the ONE module that owns the transform between Source 2 world
 * coordinates (as decoded by @deademx/engine) and pixels of the map view,
 * plus the canonical map geometry used to draw the schematic.
 *
 * All geometry below was MEASURED from real replays parsed by
 * @deademx/engine (per-Y-band 1st/99th percentile of player positions),
 * not guessed:
 *
 *   • the playable area is a rhombus ("diamond"): a square rotated 45°,
 *     symmetric about the origin;
 *   • the two bases sit at the top/bottom vertices, (0, ±10100);
 *   • half-width at mid is ≈ 8500 world units, half-height ≈ 10600;
 *   • team 2 (AMBER) spawns south, team 3 (SAPPHIRE) spawns north;
 *   • before the match starts both teams stand in a staging room far off the
 *     map at x ≈ -13400 — those samples are outside the footprint and are
 *     clipped from the map view (see STAGING_X_LIMIT).
 */

export interface WorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Image config for the background map.
 * Point your VS Code to public/map/minimap.png to change the image.
 */
export const MINIMAP_IMAGE = {
  src: "/map/minimap.png",
  /**
   * What world coordinates the EDGES of the image represent.
   * If the image is perfectly centered and square, min/max will be equal.
   */
  bounds: {
    minX: -10000,
    maxX: 10000,
    minY: -10000,
    maxY: 10000,
  },
} as const;

/** Fixed world window the map view always renders, in world units. */
export const WORLD_VIEW: WorldBounds = MINIMAP_IMAGE.bounds;

/** Positions further left than this are the pre-game staging room, not the map. */
export const STAGING_X_LIMIT = -9600;

export const BASES = {
  /** team 3 — SAPPHIRE */
  north: { x: 0, y: 10100, team: 3, label: "SAPPHIRE BASE" },
  /** team 2 — AMBER */
  south: { x: 0, y: -10100, team: 2, label: "AMBER BASE" },
} as const;

/**
 * Half-width of the playable area as a function of |y| (world units),
 * measured from real player positions. Used to draw the map footprint and
 * to clip out-of-map samples.
 */
export const FOOTPRINT_PROFILE: Array<[absY: number, halfWidth: number]> = [
  [10600, 170],
  [10118, 300],
  [9155, 430],
  [8191, 680],
  [7227, 1450],
  [6264, 3350],
  [5300, 5850],
  [4336, 6480],
  [3373, 7100],
  [2409, 8360],
  [1445, 8420],
  [0, 8520],
];

/** Lane crossing offsets at mid (y = 0), outer → inner → inner → outer. */
export const LANE_OFFSETS_AT_MID = [-7850, -2950, 2950, 7850];

/** Interpolated half-width of the map at a given world Y. */
export function footprintHalfWidthAt(y: number): number {
  const ay = Math.abs(y);
  const p = FOOTPRINT_PROFILE;

  if (ay >= p[0][0]) return 0;

  for (let i = 0; i < p.length - 1; i++) {
    const [y0, w0] = p[i];
    const [y1, w1] = p[i + 1];
    if (ay <= y0 && ay >= y1) {
      const k = (ay - y1) / Math.max(y0 - y1, 1e-6);
      return w1 + (w0 - w1) * k;
    }
  }

  return p[p.length - 1][1];
}

/**
 * We used to clip samples outside the map, but now we show everything
 * so you can see movement even in the staging rooms or at the edges.
 */
export function isInsideMap(x: number, y: number): boolean {
  return true;
}

/** Closed outline of the playable area, in world coordinates. */
export function footprintPolygon(): Array<[number, number]> {
  const right: Array<[number, number]> = [];
  const left: Array<[number, number]> = [];

  // top → bottom along the right edge, then bottom → top along the left edge
  for (const [ay, hw] of FOOTPRINT_PROFILE) right.push([hw, ay]);
  for (let i = FOOTPRINT_PROFILE.length - 1; i >= 0; i--) {
    const [ay, hw] = FOOTPRINT_PROFILE[i];
    right.push([hw, -ay]);
  }
  for (const [ay, hw] of FOOTPRINT_PROFILE) left.push([-hw, -ay]);
  for (let i = FOOTPRINT_PROFILE.length - 1; i >= 0; i--) {
    const [ay, hw] = FOOTPRINT_PROFILE[i];
    left.push([-hw, ay]);
  }

  return [...right, ...left];
}

export interface Calibration {
  scale: number;
  offsetX: number;
  offsetY: number;
  minX: number;
  maxY: number;
  viewport: number;
}

/**
 * Fits the fixed world window into a square viewport (css pixels),
 * preserving aspect ratio. Because the window is fixed, the map schematic
 * and every parsed position always share one coordinate frame.
 */
export function calibrate(viewport: number, bounds: WorldBounds = WORLD_VIEW): Calibration {
  const spanX = Math.max(bounds.maxX - bounds.minX, 1e-3);
  const spanY = Math.max(bounds.maxY - bounds.minY, 1e-3);

  const scale = Math.min(viewport / spanX, viewport / spanY);

  const offsetX = (viewport - spanX * scale) / 2;
  const offsetY = (viewport - spanY * scale) / 2;

  return { scale, offsetX, offsetY, minX: bounds.minX, maxY: bounds.maxY, viewport };
}

/** world → map pixel (css pixels inside the square viewport) */
export function worldToMap(c: Calibration, x: number, y: number): [number, number] {
  return [(x - c.minX) * c.scale + c.offsetX, (c.maxY - y) * c.scale + c.offsetY];
}
