import {
  resolveProfile,
  steam64,
  history,
  ReplayError,
} from "@/lib/server/deadlock";
import {
  db,
  current,
  session,
  safe,
  limited,
  start,
  fail,
} from "@/lib/server/store";
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
const derive = promisify(scrypt);
const err = (message: string, status = 400) =>
  Response.json({ message }, { status });
export async function GET(req: Request) {
  const me = await current();
  if (!me) return Response.json({ me: null });
  const q = new URL(req.url).searchParams;
  const id = q.get("id");
  if (id) {
    const row = db()
      .prepare("SELECT result FROM reports WHERE id=? AND (uid=? OR ?=1)")
      .get(id, me.id, me.admin);
    if (!row?.result) return err("Отчёт недоступен", 404);
    return new Response(gunzipSync(row.result as Uint8Array).toString(), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private,no-store",
      },
    });
  }
  const args: (string | number)[] = [me.id, me.admin];
  let where =
    " FROM reports r JOIN members m ON m.id=r.uid WHERE (r.uid=? OR ?=1)";
  const term = q.get("q")?.trim();
  if (term) {
    where +=
      " AND instr(lower(m.login||' '||r.label||' '||r.steam||' '||r.matchid),lower(?))>0";
    args.push(term);
  }
  if (q.get("status")) {
    where += " AND status=?";
    args.push(q.get("status")!);
  }
  if (q.get("days")) {
    where += " AND created>=?";
    args.push(Date.now() - Number(q.get("days")) * 86400000);
  }
  const stats = db()
    .prepare(
      "SELECT count(*) total,count(distinct uid) active,count(result) ready,coalesce(sum(points),0) points" +
        where,
    )
    .get(...args);
  const rows = db()
    .prepare(
      "SELECT r.id,login,label,created,steam,matchid,status,points,players,duration" +
        where +
        " ORDER BY r.id DESC LIMIT 20 OFFSET ?",
    )
    .all(...args, Math.max(0, Number(q.get("page")) || 0) * 20);
  const users = me.admin
    ? db().prepare("SELECT count(*) n FROM members").get()?.n
    : null;
  return Response.json(
    { me, stats, rows, users },
    { headers: { "Cache-Control": "private,no-store" } },
  );
}
export async function POST(req: Request) {
  if (!safe(req)) return err("Проверьте адрес сайта", 403);
  const body = await req.json().catch(() => null);
  if (!body) return err("Некорректный запрос");
  const { action } = body;
  if (action === "logout") {
    await session();
    return Response.json({ ok: true });
  }
  if (action === "register" || action === "login") {
    const login = String(body.login).trim().toLowerCase(),
      pass = String(body.pass);
    if (
      !/^[a-zа-яё0-9_.-]{3,32}$/iu.test(login) ||
      pass.length < 8 ||
      pass.length > 128
    )
      return err("Логин 3–32 символа, пароль 8–128 символов");
    if (limited("auth:" + login, 10) || limited("auth", 100))
      return err("Повторите через минуту", 429);
    const row = db()
      .prepare("SELECT id,secret FROM members WHERE login=?")
      .get(login);
    const [salt, saved] = row
      ? String(row.secret).split(":")
      : [randomBytes(16).toString("hex"), ""];
    const key = (await derive(pass, salt, 64)) as Buffer;
    let token: string | undefined;
    if (action === "register") {
      const result = db()
        .prepare(
          "INSERT OR IGNORE INTO members(login,secret,joined) VALUES(?,?,?)",
        )
        .run(login, salt + ":" + key.toString("hex"), Date.now());
      if (!result.changes) return err("Логин уже занят");
      token = await session(Number(result.lastInsertRowid));
    } else {
      if (!row || !timingSafeEqual(key, Buffer.from(saved, "hex")))
        return err("Неверный логин или пароль", 401);
      token = await session(Number(row.id));
    }
    return Response.json({ ok: true, token });
  }
  const me = await current();
  if (!me) return err("Войдите снова", 401);
  if (action === "delete") {
    db()
      .prepare("DELETE FROM reports WHERE id=? AND (uid=? OR ?=1)")
      .run(Number(body.id), me.id, me.admin);
    return Response.json({ ok: true });
  }
  if (action !== "history") return err("Неизвестное действие");
  if (limited("lookup:" + me.id, 10)) return err("Повторите через минуту", 429);
  let id: number | undefined;
  try {
    const account = await resolveProfile(
      String(body.steam || "").slice(0, 512),
    );
    const steam = steam64(account);
    id = start(me.id, "История матчей", steam);
    const matches = await history(me.id, account);
    fail(id, "Поиск");
    return Response.json({ matches, steam });
  } catch (e) {
    if (id) fail(id);
    return err(
      e instanceof ReplayError
        ? e.message
        : "Не удалось получить историю. Повтори запрос позже.",
      e instanceof ReplayError && e.kind === "invalid" ? 400 : 502,
    );
  }
}
