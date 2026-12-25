/** Shared app-side types mirroring @deademx/engine's movement API. */

export interface MovementRecord {
  /** seconds since demo start */
  t: number;
  playerId: number;
  playerName: string;
  hero: number | null;
  team: number;
  x: number;
  y: number;
  z: number | null;
}

export interface PlayerInfo {
  playerId: number;
  playerName: string;
  hero: number | null;
  team: number;
  recordCount: number;
  firstSeen: number | null;
  lastSeen: number | null;
}

export interface DemoMeta {
  gameMode?: number;
  mapName: string | null;
  serverName: string | null;
  game: string | null;
  gameDirectory: string | null;
  buildNum: number | null;
  durationSeconds: number;
  tickRate: number;
  sampledTicks: number;
  sampleIntervalTicks: number;
  positionsParsed: number;
  playersTracked: number;
  pawnsFound: number;
  controllersFound: number;
  worldBounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  } | null;
  fileBytes: number;
  parseMs: number;
  engine: string;
}

export interface ParseSuccessResponse {
  focus?: Focus;
  deaths?: MovementRecord[];
  ok: true;
  meta: DemoMeta;
  players: PlayerInfo[];
  records: MovementRecord[];
  warnings: string[];
  logs: string[];
}

export interface ParseErrorResponse {
  ok: false;
  error: {
    code: string;
    message: string;
    details: string[];
    logs: string[];
  };
}

export type ParseResponse = ParseSuccessResponse | ParseErrorResponse;

export interface MatchSummary {
  match_id: number;
  start_time: number;
  hero: number;
  duration: number;
  kills: number;
  deaths: number;
  assists: number;
  gameMode: number;
  cached?: boolean;
}
export interface Focus {
  steam: string;
  playerId: number | null;
  method: "steam" | "hero" | "unknown";
}
