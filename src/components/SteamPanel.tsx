"use client";
import { useState, useRef } from "react";
import { ArrowRight, Search, Square } from "lucide-react";
import type { MatchSummary, ParseSuccessResponse } from "@/lib/types";
import names from "@/lib/heroes.json";
import { formatClock } from "./panels";
import { dhHeaders } from "@/lib/sessionToken";

export const heroLabel = (id: number | null) =>
  id
    ? (names as Record<string, string>)[String(id)] || "Герой " + id
    : "Герой неизвестен";
type Props = {
  busy: boolean;
  run: (label: string, fn: () => Promise<void>) => void;
  status: (message: string) => void;
  open: (demo: ParseSuccessResponse, name: string) => void;
  user: number;
};
async function post(route: string, body: object, signal: AbortSignal) {
  const res = await fetch("/api/" + route, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...dhHeaders() },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Error(data.message || "Сервис временно недоступен");
  }
  return res;
}
export default function SteamPanel({ busy, run, status, open, user }: Props) {
  const saved = "deadheat.profile." + user;
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(saved) || "";
    } catch {
      return "";
    }
  });
  const [steam, setSteam] = useState("");
  const [list, setList] = useState<MatchSummary[]>();
  const [hero, setHero] = useState(""),
    [remember, save] = useState(!!value);
  const [fast, setFast] = useState(false);
  const abort = useRef<AbortController | null>(null);
  function execute(fn: (signal: AbortSignal) => Promise<void>) {
    run("Ищем запись…", async () => {
      const active = new AbortController();
      abort.current = active;
      try {
        await fn(active.signal);
      } catch (e) {
        if (!active.signal.aborted) throw e;
      } finally {
        abort.current = null;
      }
    });
  }
  async function replay(signal: AbortSignal, profile: string, match?: string) {
    const res = await post(
      "replay",
      { steam: profile, match, latest: !match, fast },
      signal,
    );
    if (!res.body) throw Error("Пустой ответ сервера");
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let tail = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const events = (tail + value).split("\n");
      tail = events.pop() || "";
      for (const line of events) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.error) throw Error(event.error);
        if (event.id) {
          const report = await fetch("/api/hub?id=" + event.id, {
            signal,
            cache: "no-store",
            headers: { ...dhHeaders() },
          });
          if (!report.ok) throw Error("Отчёт не найден");
          open(await report.json(), "Матч №" + event.match);
          return;
        }
        status(
          "Матч " +
            event.match +
            " · " +
            event.index +
            "/" +
            event.total +
            " · " +
            event.message,
        );
      }
    }
    throw Error("Обработка прервалась. Проверь историю.");
  }
  function find(latest: boolean) {
    execute(async (signal) => {
      setList(undefined);
      setHero("");
      status("Получаем историю матчей Steam…");
      const result = await (
        await post("hub", { action: "history", steam: value }, signal)
      ).json();
      setSteam(result.steam);
      setList(result.matches);
      try {
        if (remember) localStorage.setItem(saved, result.steam);
        else localStorage.removeItem(saved);
      } catch {
        /* optional device preference */
      }
      if (latest && result.matches.length) await replay(signal, result.steam);
    });
  }
  const filtered = list?.filter((m) => !hero || String(m.hero) === hero);
  return (
    <section className="box steam">
      <h2>Матчи Steam</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          find(false);
        }}
      >
        <div className="line">
          <input
            required
            disabled={busy}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setList(undefined);
            }}
            placeholder="Ссылка на профиль, Steam ID или код друга"
            aria-label="Профиль Steam"
          />
          <button disabled={busy}>
            <Search size={16} />
            Найти матчи
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !value.trim()}
            onClick={() => find(true)}
          >
            Разобрать последний доступный <ArrowRight size={16} />
          </button>
        </div>
        <label className="remember">
          <input
            type="checkbox"
            checked={fast}
            disabled={busy}
            onChange={(e) => setFast(e.target.checked)}
          />
          Быстрый режим · использовать координаты матча без скачивания демки
        </label>
        <label className="remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => {
              save(e.target.checked);
              if (!e.target.checked)
                try {
                  localStorage.removeItem(saved);
                } catch {}
            }}
          />
          Запомнить профиль на этом устройстве
        </label>
      </form>
      {busy && abort.current && (
        <button onClick={() => abort.current?.abort()}>
          <Square size={13} />
          Остановить ожидание
        </button>
      )}
      {list && (
        <>
          <div className="bar">
            <p>
              Steam {steam} · Матчей в списке {filtered?.length}
            </p>
            <select
              aria-label="Герой"
              value={hero}
              onChange={(e) => setHero(e.target.value)}
            >
              <option value="">Все герои</option>
              {[...new Set(list.map((m) => m.hero))].map((id) => (
                <option key={id} value={id}>
                  {heroLabel(id)}
                </option>
              ))}
            </select>
          </div>
          {!list.length && (
            <p>
              Публичных матчей не найдено. Проверь профиль или введи номер
              матча.
            </p>
          )}
          <div className="games">
            {filtered?.map((m) => (
              <button
                key={m.match_id}
                disabled={busy || m.gameMode !== 1}
                onClick={() =>
                  execute((signal) => replay(signal, steam, String(m.match_id)))
                }
              >
                <b>{heroLabel(m.hero)}</b>
                <span>№{m.match_id}</span>
                <span>
                  {new Date(m.start_time * 1000).toLocaleString("ru-RU", {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </span>
                <span>{formatClock(m.duration)}</span>
                <span title="Убийства / смерти / помощи">
                  {m.kills} / {m.deaths} / {m.assists}
                </span>
                <strong>
                  {m.gameMode !== 1
                    ? "Другой режим"
                    : m.cached
                      ? "Открыть"
                      : "Анализировать"}
                </strong>
              </button>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>По номеру матча</summary>
        <form
          className="line"
          onSubmit={(e) => {
            e.preventDefault();
            const match = String(new FormData(e.currentTarget).get("id"));
            execute((signal) => replay(signal, "", match));
          }}
        >
          <input
            name="id"
            required
            pattern="[0-9]{1,15}"
            aria-label="Номер матча"
            placeholder="Номер матча"
          />
          <button disabled={busy}>Разобрать</button>
        </form>
      </details>
    </section>
  );
}
