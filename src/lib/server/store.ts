import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { gzipSync } from "node:zlib";
import type { Info } from "./deadlock";
import { parseDemoBuffer } from "./parseService";
export type Member = { id: number; login: string; admin: number };
let connection: DatabaseSync;
export function db() {
  if (connection) return connection;
  mkdirSync(".deadheat", { recursive: true, mode: 0o700 });
  const sql = new DatabaseSync(".deadheat/data.sqlite");
  sql.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS members(id INTEGER PRIMARY KEY, login TEXT UNIQUE, secret TEXT, admin INTEGER DEFAULT 0, joined INTEGER);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, uid INTEGER, expires INTEGER);
 CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER,created INTEGER,label TEXT,steam TEXT,matchid TEXT,status TEXT,points INTEGER DEFAULT 0,players INTEGER DEFAULT 0,duration INTEGER DEFAULT 0,result BLOB);
 CREATE INDEX IF NOT EXISTS owner ON reports(uid,created);
 CREATE TABLE IF NOT EXISTS recent(uid INTEGER,steam TEXT,matchid TEXT,hero INTEGER,expiry INTEGER,PRIMARY KEY(uid,steam,matchid));
 CREATE INDEX IF NOT EXISTS by_match ON reports(uid,steam,matchid);
 CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY,n INTEGER,until INTEGER);`);
  connection = sql;
  return sql;
}
export function limited(key: string, max: number) {
  const now = Date.now();
  db().prepare("DELETE FROM limits WHERE until<=?").run(now);
  const row = db()
    .prepare(
      "INSERT INTO limits VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1 RETURNING n",
    )
    .get(key, now + 60000)!;
  return Number(row.n) > max;
}
export function safe(req: Request) {
  const origin = req.headers.get("origin");
  if (process.env.APP_ORIGIN) return origin === process.env.APP_ORIGIN;
  return (
    !!origin &&
    /^https?:\/\//.test(origin) &&
    new URL(origin).host === req.headers.get("host")
  );
}
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export async function current() {
  // Primary carrier is the httpOnly cookie; the x-dh-token header (sent
  // from localStorage by the client) is the fallback for embedded contexts
  // where browsers withhold cookies, e.g. the cross-site preview iframe.
  const token =
    (await headers()).get("x-dh-token") ||
    (await cookies()).get("dh")?.value;
  if (!token) return null;
  return db()
    .prepare(
      "SELECT id,login,admin FROM members JOIN sessions ON uid=id WHERE token=? AND expires>?",
    )
    .get(hash(token), Date.now()) as Member | undefined;
}
export async function session(uid?: number) {
  const jar = await cookies();
  const presented =
    (await headers()).get("x-dh-token") || jar.get("dh")?.value || "";
  db()
    .prepare("DELETE FROM sessions WHERE token=? OR expires<=?")
    .run(hash(presented), Date.now());
  jar.delete("dh");
  if (uid) {
    const token = randomBytes(32).toString("hex");
    db()
      .prepare("INSERT INTO sessions VALUES(?,?,?)")
      .run(hash(token), uid, Date.now() + 604800000);
    // The Arena live preview embeds the app in an iframe on another site.
    // A SameSite=Lax cookie is withheld by browsers on requests from such
    // a cross-site iframe, so login succeeded but every following request
    // looked anonymous. Over HTTPS (incl. *.e2b.app previews) use
    // SameSite=None; Secure, which browsers do send in that context.
    // Plain-HTTP local development keeps Lax without Secure.
    const h = await headers();
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
    const https =
      proto === "https" ||
      process.env.APP_ORIGIN?.startsWith("https://") ||
      host.endsWith(".e2b.app") ||
      host.includes(".e2b.app:");
    jar.set("dh", token, {
      httpOnly: true,
      sameSite: https ? "none" : "lax",
      secure: https,
      path: "/",
      maxAge: 604800,
    });
    // Also handed to the client so it can send x-dh-token as a fallback
    // carrier when cookies are blocked in its embedding context.
    return token;
  }
}
export function start(uid: number, label: string, steam = "", match = "") {
  return Number(
    db()
      .prepare(
        "INSERT INTO reports(uid,created,label,steam,matchid,status) VALUES(?,?,?,?,?,?)",
      )
      .run(uid, Date.now(), label.slice(0, 160), steam, match, "Обработка")
      .lastInsertRowid,
  );
}
export function fail(id: number, status = "Ошибка") {
  db().prepare("UPDATE reports SET status=? WHERE id=?").run(status, id);
}
export async function analyze(
  uid: number,
  buffer: Buffer | null,
  name: string,
  id = start(uid, name),
  profile?: { steam: string; account: number; hero: number },
  info?: Info | null,
  alternate?: unknown,
) {
  try {
    const response = buffer
      ? await parseDemoBuffer(buffer, name, []).catch((error) => {
          if (!alternate) throw error;
          console.warn(
            "[DeadHeat] parser fallback",
            error instanceof Error ? error.name : "parser",
          );
          return Response.json(alternate);
        })
      : Response.json(alternate);
    const parsed = await response.json();
    const payload = parsed?.ok ? parsed : alternate || parsed;
    if (!payload.ok) {
      fail(id);
      return Response.json(payload, { status: response.status });
    }
    // Controller indexes are local to the demo. Only match by account, or an unambiguous hero.
    type Participant = {
      accountId?: number | null;
      hero: number | null;
      playerId: number;
    };
    const participants: Participant[] = payload.players;
    if (profile) {
      const exact = participants.filter((p) => p.accountId === profile.account);
      const byHero = participants.filter(
        (p) => profile.hero > 0 && p.hero === profile.hero,
      );
      const candidate =
        exact.length === 1
          ? exact[0]
          : exact.length === 0 &&
              byHero.length === 1 &&
              byHero[0].accountId == null
            ? byHero[0]
            : null;
      payload.focus = {
        steam: profile.steam,
        playerId: candidate?.playerId ?? null,
        method: !candidate ? "unknown" : exact.length === 1 ? "steam" : "hero",
      };
    }
    if (info) {
      payload.deaths = [];
      for (const p of info.players) {
        const owner = participants.find((x) => x.accountId === p.account_id);
        if (!owner) continue;
        for (const death of p.death_details || []) {
          const pos = death.death_pos;
          if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y))
            payload.deaths.push({
              t: death.game_time_s,
              playerId: owner.playerId,
              team: p.team + 2,
              hero: p.hero_id,
              playerName: "",
              x: pos.x,
              y: pos.y,
              z: pos.z ?? null,
            });
        }
      }
      payload.meta.gameMode = info.game_mode;
      if (
        info.duration_s > 0 &&
        info.duration_s < payload.meta.durationSeconds
      ) {
        payload.records = payload.records.filter(
          (r: { t: number }) => r.t <= info.duration_s,
        );
        payload.meta.durationSeconds = info.duration_s;
        payload.meta.positionsParsed = payload.records.length;
      }
    }
    for (const player of participants) delete player.accountId;
    const stats = new Map<
      number,
      { first: number; last: number; count: number }
    >();
    for (const r of payload.records) {
      const item = stats.get(r.playerId) ?? { first: r.t, last: r.t, count: 0 };
      item.last = r.t;
      item.count++;
      stats.set(r.playerId, item);
    }
    for (const p of payload.players) {
      const item = stats.get(p.playerId);
      p.recordCount = item?.count ?? 0;
      p.firstSeen = item?.first ?? null;
      p.lastSeen = item?.last ?? null;
    }
    const bytes = gzipSync(JSON.stringify(payload), { level: 2 });
    db()
      .prepare(
        "UPDATE reports SET status='Готово',points=?,players=?,duration=?,result=? WHERE id=?",
      )
      .run(
        payload.records.length,
        payload.players.length,
        Math.round(payload.meta.durationSeconds),
        bytes,
        id,
      );
    return Response.json(payload);
  } catch (error) {
    fail(id);
    throw error;
  }
}
