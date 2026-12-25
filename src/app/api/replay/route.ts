import {
  current,
  safe,
  limited,
  analyze,
  start,
  fail,
  db,
} from "@/lib/server/store";
import {
  address,
  accountNumber,
  metadata,
  ReplayError,
  fromPaths,
} from "@/lib/server/deadlock";
import { download } from "@/lib/server/unpack";
export const maxDuration = 600;
function reason(e: unknown, stage: string, match: string) {
  const ex = e as { name?: string; code?: string; cause?: { code?: string } };
  const code = ex?.cause?.code || ex?.code || ex?.name || "UNKNOWN";
  const tag = /^[A-Za-z0-9_]{1,48}$/.test(code) ? code : "UNKNOWN";
  console.error(
    "[DeadHeat]",
    match,
    stage,
    tag,
    e instanceof Error ? e.stack?.split("\n").slice(1, 4) : "",
  );
  const hint =
    e instanceof ReplayError
      ? e.message
      : /TIMEOUT|Timeout/.test(tag)
        ? "Сервер не ответил вовремя."
        : /ENOTFOUND|EAI_AGAIN/.test(tag)
          ? "Не удалось определить адрес сервера."
          : /ECONN|UND_ERR|CERT|TLS/.test(tag)
            ? "Не удалось подключиться к источнику данных."
            : /SQLITE/.test(tag)
              ? "Проверь доступ к базе .deadheat и свободное место."
              : "Не удалось выполнить этот шаг.";
  return "Матч " + match + " · " + stage + " [" + tag + "] " + hint;
}
const running = new Set<number>();
export async function POST(req: Request) {
  const me = await current();
  const err = (message: string, status = 400) =>
    Response.json({ message }, { status });
  if (!me || !safe(req)) return err("Войдите снова", 403);
  const body = await req.json().catch(() => null);
  if (!body) return err("Проверь параметры");
  const uid = me.id;
  const steam = String(body.steam || "");
  const recent = db().prepare(
    "SELECT matchid,hero FROM recent WHERE uid=? AND steam=? AND expiry>? ORDER BY rowid",
  );
  const list = steam ? recent.all(uid, steam, Date.now()) : [];
  const candidates = body.latest
    ? list.slice(0, 10)
    : steam
      ? list.filter((r) => r.matchid === String(body.match))
      : [{ matchid: String(body.match), hero: 0 }];
  if (!candidates.length)
    return err(
      body.latest
        ? "В последних матчах нет обычных игр Midtown."
        : "Обнови список матчей выбранного Steam-профиля.",
    );
  if (candidates.some((c) => !/^\d{1,15}$/.test(String(c.matchid))))
    return err("Проверь номер матча.");
  if (running.has(uid) || running.size >= 2)
    return err("Сервер уже обрабатывает записи. Попробуй чуть позже.", 429);
  if (limited("demo:" + uid, 5))
    return err("Повтори запрос через минуту.", 429);
  running.add(uid);
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const signal = AbortSignal.any([req.signal, abort.signal]);
  const stream = new ReadableStream({
    cancel() {
      abort.abort();
    },
    async start(controller) {
      const send = (data: object) => {
        if (!signal.aborted)
          controller.enqueue(encoder.encode(JSON.stringify(data) + "\n"));
      };
      let id: number | undefined;
      let stage = "Открытие журнала",
        currentMatch = "",
        lastIssue = "";
      const fast = body.fast === true;
      try {
        let exhausted = false;
        for (const [index, c] of candidates.entries()) {
          signal.throwIfAborted();
          const match = String(c.matchid);
          currentMatch = match;
          stage = "Поиск отчёта";
          const cached = db()
            .prepare(
              "SELECT id FROM reports WHERE uid=? AND steam=? AND matchid=? AND result IS NOT NULL ORDER BY id DESC LIMIT 1",
            )
            .get(uid, steam, match);
          if (cached) {
            send({ id: cached.id, match });
            return;
          }
          const progress = (message: string) =>
            send({
              message,
              match,
              index: index + 1,
              total: candidates.length,
            });
          progress("Проверяем доступность записи…");
          id = start(uid, "Матч " + match, steam, match);
          stage = "Метаданные Deadlock API";
          let info = null;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              info = await metadata(match, signal);
              break;
            } catch (e) {
              signal.throwIfAborted();
              lastIssue = reason(e, stage, match);
              if (e instanceof ReplayError && e.kind === "limit") break;
              if (attempt === 0) progress("Повторяем запрос координат…");
            }
          }
          if (info && info.game_mode !== 1) {
            fail(id, "Другой режим");
            id = undefined;
            if (!body.latest)
              throw new ReplayError(
                "Для этого режима нужна другая карта. Выбери обычный матч Midtown.",
              );
            continue;
          }
          stage = "Чтение координат";
          let alternate = null;
          try {
            alternate = fromPaths(info);
          } catch (e) {
            lastIssue = reason(e, stage, match);
          }
          let buffer: Buffer | null = null;
          try {
            stage = "Поиск ссылки на демку";
            const url = fast
              ? null
              : await address(match, !!body.latest && index > 0, signal);
            if (url) {
              stage = "Скачивание записи Valve";
              buffer = await download(url, signal, (message) => {
                if (message.startsWith("Распаковываем"))
                  stage = "Распаковка демки";
                progress(message);
              });
            }
          } catch (e) {
            signal.throwIfAborted();
            lastIssue = reason(e, stage, match);
            if (e instanceof ReplayError && e.kind === "limit")
              exhausted = true;
            if (
              !alternate &&
              !(e instanceof ReplayError && e.kind === "missing") &&
              !body.latest
            )
              throw e;
          }
          if (!buffer && !alternate) {
            fail(id, "Недоступно");
            id = undefined;
            continue;
          }
          signal.throwIfAborted();
          progress(
            buffer
              ? "Извлекаем координаты из демозаписи…"
              : "Строим карту по сохранённым координатам матча…",
          );
          const profile = steam
            ? { steam, account: accountNumber(steam), hero: Number(c.hero) }
            : undefined;
          stage = "Разбор и сохранение карты";
          const result = await analyze(
            uid,
            buffer,
            match + ".dem",
            id,
            profile,
            info,
            alternate,
          );
          if (!result.ok) {
            fail(id);
            id = undefined;
            if (body.latest) continue;
            throw new ReplayError(
              "Не удалось разобрать эту версию записи. Выбери другой матч.",
            );
          }
          send({ id, match });
          return;
        }
        send({
          error:
            lastIssue ||
            (fast
              ? "Нет сохранённых координат. Отключи быстрый режим для поиска демозаписи."
              : exhausted
                ? "Достигнут лимит запросов Deadlock API. Попробуй позже."
                : "В выбранных матчах нет доступной записи или маршрутов Midtown. Выбери другой матч."),
        });
      } catch (e) {
        if (id)
          try {
            fail(id);
          } catch {}
        send({ error: reason(e, stage, currentMatch) });
      } finally {
        running.delete(uid);
        if (!abort.signal.aborted) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
