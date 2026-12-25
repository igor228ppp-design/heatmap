import { db } from "./store";
import type { MatchSummary } from "../types";

export class ReplayError extends Error {
  constructor(
    message: string,
    public kind: "missing" | "limit" | "service" | "invalid" = "service",
  ) {
    super(message);
  }
}
const base = BigInt("76561197960265728");
export function accountNumber(value: string) {
  if (!/^(?:\d{1,10}|\d{17})$/.test(value))
    throw new ReplayError("Проверь Steam ID или ссылку на профиль.", "invalid");
  const account = BigInt(value) - (value.length === 17 ? base : BigInt(0));
  if (account <= 0 || account > 4294967295)
    throw new ReplayError("Неверный Steam ID.", "invalid");
  return Number(account);
}
export async function resolveProfile(input: string) {
  const value = input.trim().replace(/^\[U:1:(\d+)\]$/i, "$1");
  if (/^\d+$/.test(value)) return accountNumber(value);
  const link = value.match(
    /^(?:https?:\/\/)?(?:www\.)?steamcommunity\.com\/(profiles|id)\/([a-z0-9_-]{1,64})\/?(?:[?#].*)?$/i,
  );
  if (!link)
    throw new ReplayError(
      "Введи ссылку Steam Community, SteamID64 или цифровой код друга.",
      "invalid",
    );
  if (link[1].toLowerCase() === "profiles") return accountNumber(link[2]);
  try {
    const options = {
      signal: AbortSignal.timeout(12000),
      cache: "no-store" as const,
      redirect: "error" as const,
    };
    const key = process.env.STEAM_WEB_API_KEY;
    if (key) {
      const params = new URLSearchParams({ key, vanityurl: link[2] });
      const res = await fetch(
        "https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?" +
          params,
        options,
      );
      if (res.ok) return accountNumber((await res.json()).response.steamid);
    } else {
      const res = await fetch(
        "https://steamcommunity.com/id/" + link[2] + "/?xml=1",
        options,
      );
      if (res.ok) {
        const id = (await res.text()).match(
          /<steamID64>\s*(\d{17})\s*<\/steamID64>/,
        )?.[1];
        if (id) return accountNumber(id);
      }
    }
  } catch {
    /* Steam may not expose XML for this profile. */
  }
  throw new ReplayError(
    "Steam не раскрыл ID по короткой ссылке. Введи цифровой Steam ID или код друга.",
    "invalid",
  );
}
async function api(path: string, signal?: AbortSignal) {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (process.env.DEADLOCK_API_KEY)
    headers["X-API-Key"] = process.env.DEADLOCK_API_KEY;
  const stop = AbortSignal.timeout(25000);
  const response = await fetch("https://api.deadlock-api.com/v1/" + path, {
    headers,
    cache: "no-store",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, stop]) : stop,
  });
  if (response.status === 429)
    throw new ReplayError(
      "Достигнут лимит Deadlock API. Попробуй позже.",
      "limit",
    );
  if (response.status === 404) return null;
  if (!response.ok)
    throw new ReplayError("Deadlock API временно недоступен. Попробуй позже.");
  return response.json();
}
export async function history(uid: number, account: number) {
  const raw = await api("players/" + account + "/match-history");
  if (!raw) return [];
  if (!Array.isArray(raw))
    throw new ReplayError("Не удалось прочитать историю матчей.");
  const seen = new Set<number>();
  const rows: MatchSummary[] = [];
  for (const entry of raw) {
    const id = Number(entry.match_id);
    if (
      Number(entry.account_id) !== account ||
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      seen.has(id)
    )
      continue;
    seen.add(id);
    rows.push({
      match_id: id,
      start_time: Number(entry.start_time) || 0,
      hero: Number(entry.hero_id) || 0,
      duration: Number(entry.match_duration_s) || 0,
      kills: Number(entry.player_kills) || 0,
      deaths: Number(entry.player_deaths) || 0,
      assists: Number(entry.player_assists) || 0,
      gameMode: Number(entry.game_mode),
    });
  }
  const matches = rows
    .sort((a, b) => b.start_time - a.start_time || b.match_id - a.match_id)
    .slice(0, 30);
  const sql = db();
  sql.prepare("DELETE FROM recent WHERE expiry<?").run(Date.now());
  sql
    .prepare("DELETE FROM recent WHERE uid=? AND steam=?")
    .run(uid, steam64(account));
  const save = sql.prepare("INSERT OR REPLACE INTO recent VALUES(?,?,?,?,?)");
  const ready = sql.prepare(
    "SELECT id FROM reports WHERE uid=? AND steam=? AND matchid=? AND result IS NOT NULL ORDER BY id DESC LIMIT 1",
  );
  const steam = String(base + BigInt(account));
  for (const m of matches) {
    if (m.gameMode === 1)
      save.run(uid, steam, String(m.match_id), m.hero, Date.now() + 86400000);
    m.cached = !!ready.get(uid, steam, String(m.match_id));
  }
  return matches;
}
export function steam64(account: number) {
  return String(base + BigInt(account));
}
export async function address(
  match: string,
  storedOnly: boolean,
  signal: AbortSignal,
) {
  const item = await api(
    "matches/" + match + "/salts" + (storedOnly ? "?disable_steam=true" : ""),
    signal,
  );
  if (!item || String(item.match_id) !== match) return null;
  let value = item.demo_url;
  if (
    !value &&
    Number.isInteger(item.cluster_id) &&
    Number.isInteger(item.replay_salt)
  ) {
    value =
      "http://replay" +
      item.cluster_id +
      ".valve.net/1422450/" +
      match +
      "_" +
      item.replay_salt +
      ".dem.bz2";
  }
  if (!value) return null;
  const url = new URL(value);
  if (
    !/^https?:$/.test(url.protocol) ||
    !/^replay\d+\.valve\.net$/.test(url.hostname) ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/1422450\/\d+_\d+\.dem(?:\.bz2|\.zst)?$/.test(url.pathname) ||
    !url.pathname.startsWith("/1422450/" + match + "_")
  )
    return null;
  return url;
}

type PathData = {
  player_slot: number;
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  x_pos: number[];
  y_pos: number[];
  health?: number[];
};
type PlayerData = {
  account_id: number;
  player_slot: number;
  hero_id: number;
  team: number;
  death_details?: {
    game_time_s: number;
    death_pos: { x: number; y: number; z: number };
  }[];
};
export type Info = {
  game_mode: number;
  match_id: number;
  duration_s: number;
  players: PlayerData[];
  match_paths?: {
    interval_s: number;
    x_resolution: number;
    y_resolution: number;
    paths: PathData[];
  };
};
export async function metadata(
  match: string,
  signal: AbortSignal,
): Promise<Info | null> {
  const result = await api(
    "matches/" + match + "/metadata?disable_steam=true",
    signal,
  );
  const info = result?.match_info;
  return info && String(info.match_id) === match && Array.isArray(info.players)
    ? info
    : null;
}
export function fromPaths(info: Info | null) {
  const paths = info?.match_paths;
  if (
    !info ||
    !paths?.paths?.length ||
    !(paths.interval_s > 0 && paths.x_resolution > 0 && paths.y_resolution > 0)
  )
    return null;
  const records = [],
    players = [];
  for (const p of info.players) {
    const path = paths.paths.find((t) => t.player_slot === p.player_slot);
    if (!path?.x_pos || !path.y_pos) continue;
    const playerId = p.player_slot,
      team = p.team + 2,
      hero = p.hero_id,
      playerName = "Слот " + (playerId + 1);
    let recordCount = 0,
      firstSeen = null,
      lastSeen = null;
    for (let i = 0; i < Math.min(path.x_pos.length, path.y_pos.length); i++) {
      if (path.health?.[i] === 0) continue;
      const t = i * paths.interval_s;
      const x =
        path.x_min +
        (path.x_pos[i] * (path.x_max - path.x_min)) / paths.x_resolution;
      const y =
        path.y_min +
        (path.y_pos[i] * (path.y_max - path.y_min)) / paths.y_resolution;
      if (
        !Number.isFinite(x + y) ||
        t > info.duration_s ||
        records.length >= 200000
      )
        continue;
      firstSeen ??= t;
      lastSeen = t;
      recordCount++;
      records.push({ playerId, playerName, hero, team, t, x, y, z: null });
    }
    if (recordCount)
      players.push({
        playerId,
        playerName,
        hero,
        team,
        accountId: p.account_id,
        recordCount,
        firstSeen,
        lastSeen,
      });
  }
  if (!records.length) return null;
  records.sort((a, b) => a.t - b.t);
  return {
    ok: true,
    records,
    players,
    meta: {
      mapName: "Midtown",
      durationSeconds: info.duration_s,
      engine: "match_paths",
      playersTracked: players.length,
      positionsParsed: records.length,
    },
    warnings: [
      "Использованы координаты из истории матча. Данные о высоте недоступны.",
    ],
    logs: ["Deadlock API · match_paths"],
  };
}
