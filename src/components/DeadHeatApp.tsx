"use client";
import { useEffect, useState, useMemo, useRef } from "react";
import {
  Crosshair,
  Download,
  Upload,
  LogOut,
  Trash2,
  ArrowRight,
  ArrowLeft,
  Play,
  Pause,
  Layers,
  Users,
} from "lucide-react";
import type { ParseSuccessResponse as Demo } from "@/lib/types";
import { uploadDemo } from "@/lib/upload";
import { dhHeaders, setDhToken } from "@/lib/sessionToken";
import SteamPanel, { heroLabel } from "./SteamPanel";
import { isInsideMap, layers, type Layer } from "@/lib/mapCalibration";
import HeatmapCanvas, { type ViewMode } from "./HeatmapCanvas";
import {
  TimeRangeSlider,
  formatClock,
  PLAYER_COLORS,
  teamLabel,
} from "./panels";

type Row = {
  id: number;
  login: string;
  label: string;
  steam: string;
  matchid: string;
  status: string;
  created: number;
  points: number;
  players: number;
  duration: number;
};
type Hub = {
  me: { id: number; admin: number; login: string } | null;
  rows: Row[];
  users: number;
  stats: { total: number; ready: number; active: number; points: number };
};

async function request(path: string, body?: object) {
  const res = await fetch(
    "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", ...dhHeaders() },
          body: JSON.stringify(body),
        }
      : { cache: "no-store", headers: { ...dhHeaders() } },
  );
  const json = await res.json().catch(() => ({}));
  // Login/register returns the session token: keep a copy in localStorage
  // so auth still works where browsers withhold cookies (preview iframe).
  if (typeof json?.token === "string" && json.token) setDhToken(json.token);
  if ((body as { action?: string } | undefined)?.action === "logout")
    setDhToken("");
  if (!res.ok || json.ok === false)
    throw Error(json.message || json.error?.message || "Запрос не выполнен");
  return json;
}
const date = (t: number) =>
  new Date(t).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  });
const num = (n: number) => n.toLocaleString("ru-RU");
export default function DeadHeatApp() {
  const [hub, setHub] = useState<Hub>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState("");
  const [demo, setDemo] = useState<Demo>(),
    [name, setName] = useState(""),
    [reg, setReg] = useState(false);
  const [q, setQ] = useState(""),
    [days, setDays] = useState(""),
    [status, setStatus] = useState(""),
    [page, setPage] = useState(0),
    [revision, refresh] = useState(0);

  const [drag, setDrag] = useState(false);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        request(
          "hub?" + new URLSearchParams({ q, days, status, page: String(page) }),
        )
          .then((v) => {
            if (live) setHub(v);
          })
          .catch(() => {
            if (live) setError("Не удалось открыть журнал");
          }),
      180,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, days, status, page, revision]);
  async function run(
    label: string,
    fn: () => Promise<void>,
  ): Promise<string | null> {
    if (busy) return null;
    setBusy(label);
    setError("");
    try {
      await fn();
      return null;
    } catch (e) {
      const message =
        e instanceof Error ? e.message : "Не удалось выполнить запрос";
      setError(message);
      return message;
    } finally {
      setBusy("");
      refresh((r) => r + 1);
    }
  }
  function upload(file?: File) {
    if (!file) return;
    run("Читаем файл…", async () => {
      if (!/\.dem$/i.test(file.name) || !file.size || file.size > 1073741824)
        throw Error("Выберите .dem до 1 ГиБ");
      const result = await uploadDemo(file, (p) =>
        setBusy(
          p.uploadedBytes === p.totalBytes
            ? "Разбираем позиции игроков…"
            : "Загрузка " +
                Math.round((100 * p.uploadedBytes) / p.totalBytes) +
                "%",
        ),
      );
      if (!result.ok) throw Error(result.error.message);
      setName(file.name);
      setDemo(result);
    });
  }
  const me = hub?.me;
  return (
    <div className={"app-shell" + (demo && me ? " is-viewer" : "")}>
      <header className="app-header">
        <div className="app-header-inner">
          <strong className="brand">
            <Crosshair size={22} /> DEAD<span>HEAT</span>
          </strong>
          {me && demo && (
            <button className="ghost-btn" onClick={() => setDemo(undefined)}>
              <ArrowLeft size={16} /> К матчам
            </button>
          )}
          {me && (
            <>
              <span className="user-chip push">
                {me.login} {me.admin ? "· Администратор" : ""}
              </span>
              <button
                className="ghost-btn"
                disabled={!!busy}
                onClick={() =>
                  run("Выход…", async () => {
                    await request("hub", { action: "logout" });
                    location.reload();
                  })
                }
              >
                <LogOut size={16} />
                Выйти
              </button>
            </>
          )}
        </div>
      </header>
      <main className="app-main">
        {(error || busy) && (
          <div className="notice-stack" aria-live="polite">
            {error && <p role="alert">{error}</p>}
            {busy && <p role="status">{busy}</p>}
          </div>
        )}
        {!hub ? (
          <div className="connecting">
            <span className="spinner" /> Подключение…
          </div>
        ) : !me ? (
          <div className="welcome">
            <div>
              <small>DEADLOCK / АНАЛИЗ МАТЧЕЙ</small>
              <h1>
                Где прошёл
                <br />
                твой <em>матч?</em>
              </h1>
              <p>
                Разбери маршрут по минутам и сравни, где обе команды проводили
                больше времени.
              </p>
              <div className="welcome-chips">
                <span>Steam · разбор без файла</span>
                <span>Локальная .dem до 1 ГиБ</span>
                <span>Экспорт PNG и CSV</span>
              </div>
            </div>
            <form
              className="box login"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                const wasReg = reg;
                void (async () => {
                  const msg = await run("Входим…", async () => {
                    await request("hub", {
                      ...fields,
                      action: wasReg ? "register" : "login",
                    });
                  });
                  // "Логин уже занят" while registering almost always means
                  // the user actually needs to log in — switch the form
                  // for them instead of leaving a dead-end error.
                  if (wasReg && msg?.includes("уже занят")) {
                    setReg(false);
                    setError(
                      "Этот логин уже существует. Я переключил форму на вход — введи пароль от этого аккаунта. Если пароль не помнишь, придумай новый логин и снова нажми «Регистрация».",
                    );
                  }
                })();
              }}
            >
              <h2>{reg ? "Создать аккаунт" : "Вход в DeadHeat"}</h2>
              <label>
                Логин
                <input
                  name="login"
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={32}
                />
              </label>
              <label>
                Пароль
                <input
                  name="pass"
                  type="password"
                  autoComplete={reg ? "new-password" : "current-password"}
                  required
                  minLength={8}
                  maxLength={128}
                  placeholder="От 8 символов"
                />
              </label>
              <button className="primary" disabled={!!busy}>
                {reg ? "Зарегистрироваться" : "Войти"} <ArrowRight size={17} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setReg(!reg);
                  setError("");
                }}
              >
                {reg ? "Уже есть аккаунт" : "Регистрация"}
              </button>
              <p className="auth-hint">
                {reg
                  ? "Логин должен быть совсем новым. Если он уже существует, форма сама переключится на вход."
                  : "Нет аккаунта? Нажми «Регистрация» и придумай новый логин. Если аккаунт уже есть — просто введи его логин и пароль здесь."}
              </p>
            </form>
          </div>
        ) : demo ? (
          <Viewer data={demo} name={name} />
        ) : (
          <div className="hub-layout">
            <SteamPanel
              user={me.id}
              busy={!!busy}
              status={setBusy}
              run={run}
              open={(d, n) => {
                setDemo(d);
                setName(n);
              }}
            />
            <div className="hub-under-steam">
              <details className="manual manual-compact">
                <summary>Загрузить локальную запись (.dem)</summary>
                <label
                  className={"box drop " + (drag ? "active" : "")}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDrag(true);
                  }}
                  onDragLeave={() => setDrag(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDrag(false);
                    upload(e.dataTransfer.files[0]);
                  }}
                >
                  <Upload size={26} />
                  <span className="drop-text">
                    <b>Перетащи демку сюда</b>
                    <small>Выбрать файл .dem · до 1 ГиБ</small>
                  </span>
                  <input
                    type="file"
                    className="sr-only"
                    accept=".dem"
                    disabled={!!busy}
                    onChange={(e) => {
                      upload(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </details>
              <p className="hub-note">
                Администратор видит запросы, имена файлов и отчёты. Историю
                можно удалить. Для некоторых матчей запись недоступна.
              </p>
            </div>
            <section className="box history-panel">
              <div className="history-head">
                <h2>{me.admin ? "Активность пользователей" : "История"}</h2>
                <div className="stat-chips">
                  {Object.entries({
                    ...(me.admin
                      ? {
                          "Всего аккаунтов": hub.users,
                          Активных: hub.stats.active,
                        }
                      : {}),
                    Запросов: hub.stats.total,
                    "Готовых карт": hub.stats.ready,
                    Позиций: hub.stats.points,
                  }).map(([k, v]) => (
                    <span className="stat-chip" key={k}>
                      {k}
                      <b>{num(v)}</b>
                    </span>
                  ))}
                </div>
              </div>
              <div className="history-filters">
                <input
                  placeholder="Логин, Steam ID, матч или файл"
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setPage(0);
                  }}
                />
                <select
                  aria-label="Период"
                  value={days}
                  onChange={(e) => {
                    setDays(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Всё время</option>
                  {[1, 7, 30, 90].map((d) => (
                    <option key={d} value={d}>
                      {d} дн.
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Статус"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Все статусы</option>
                  {[
                    "Готово",
                    "Обработка",
                    "Поиск",
                    "Ошибка",
                    "Недоступно",
                    "Другой режим",
                  ].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <button onClick={() => refresh((r) => r + 1)}>Обновить</button>
              </div>
              <div className="scroll history-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Время</th>
                      {!!me.admin && <th>Пользователь</th>}
                      <th>Файл / запрос</th>
                      <th>Steam ID</th>
                      <th>Статус</th>
                      <th>Игроки · время</th>
                      <th>Действия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hub.rows.map((r) => (
                      <tr key={r.id}>
                        <td>{date(r.created)}</td>
                        {!!me.admin && <td>{r.login}</td>}
                        <td>{r.label}</td>
                        <td>{r.steam || "—"}</td>
                        <td>{r.status}</td>
                        <td>
                          {r.players
                            ? r.players + " · " + formatClock(r.duration)
                            : "—"}
                        </td>
                        <td>
                          <div className="line">
                            {r.status === "Готово" && (
                              <button
                                onClick={() =>
                                  run("Открываем…", async () => {
                                    setDemo(await request("hub?id=" + r.id));
                                    setName(r.label);
                                  })
                                }
                              >
                                Открыть
                              </button>
                            )}
                            <button
                              aria-label="Удалить запись"
                              onClick={() => {
                                if (confirm("Удалить запись и её результат?"))
                                  run("Удаляем…", async () => {
                                    await request("hub", {
                                      action: "delete",
                                      id: r.id,
                                    });
                                    if (hub.rows.length === 1)
                                      setPage(Math.max(0, page - 1));
                                  });
                              }}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!hub.rows.length && <p className="empty-note">Записей нет</p>}
              <div className="history-foot">
                <button disabled={!page} onClick={() => setPage(page - 1)}>
                  ← Назад
                </button>
                <span>Страница {page + 1}</span>
                <button
                  disabled={(page + 1) * 20 >= hub.stats.total}
                  onClick={() => setPage(page + 1)}
                >
                  Далее →
                </button>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function Viewer({ data, name }: { data: Demo; name: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const players = useMemo(
    () => [...data.players].sort((a, b) => a.team - b.team),
    [data],
  );
  const duration = useMemo(
    () =>
      Math.ceil(
        data.records.reduce(
          (m, r) => Math.max(m, r.t),
          Math.max(1, data.meta.durationSeconds || 0),
        ),
      ),
    [data],
  );
  const [range, setRange] = useState<[number, number]>([0, duration]),
    [playing, play] = useState(false),
    [speed, setSpeed] = useState(10);
  const [ids, select] = useState(() =>
    data.focus?.playerId != null
      ? [data.focus.playerId]
      : players.map((p) => p.playerId),
  );
  const [layer, setLayer] = useState<Layer>(() =>
    data.meta.engine?.includes("citadel movement") ? "minimap" : "mid",
  );
  const [markers, setMarkers] = useState(false),
    [deaths, setDeaths] = useState(false);
  const subject = players.find((p) => p.playerId === data.focus?.playerId);
  const [mode, setMode] = useState<ViewMode | "compare">("heat"),
    [radius, setRadius] = useState(9),
    [opacity, setOpacity] = useState(85),
    [scheme, setScheme] = useState(true);
  const [alignment, align] = useState([100, 0, 0]);
  const [zoom, setZoom] = useState(1),
    [origin, setOrigin] = useState("50% 50%");
  const points = useMemo(() => {
    const rows = (deaths ? data.deaths || [] : data.records).filter(
      (r) => Number.isFinite(r.t) && r.t >= 0 && isInsideMap(r.x, r.y),
    );
    return {
      count: rows.length,
      x: Float32Array.from(rows, (r) => r.x),
      y: Float32Array.from(rows, (r) => r.y),
      t: Float32Array.from(rows, (r) => r.t),
      playerId: Float64Array.from(rows, (r) => r.playerId),
      team: Uint8Array.from(rows, (r) => r.team),
    };
  }, [data, deaths]);
  const teams = useMemo(() => new Set(players.map((p) => p.team)), [players]);
  const allowed = useMemo(
    () =>
      new Map(
        players.map((p) => [
          p.playerId,
          ids.includes(p.playerId) &&
            (mode !== "compare" || [2, 3].includes(p.team)),
        ]),
      ),
    [players, ids, mode],
  );
  const hist = useMemo(() => {
    const bins = Array<number>(96).fill(0);
    for (let i = 0; i < points.count; i++)
      if (allowed.get(points.playerId[i]))
        bins[Math.min(95, Math.floor((points.t[i] * 96) / duration))]++;
    return bins;
  }, [allowed, duration, points]);
  const counts = useMemo(() => {
    const byId = new Map<number, number>();
    let total = 0;
    for (let i = 0; i < points.count; i++) {
      const id = points.playerId[i];
      if (points.t[i] < range[0] || points.t[i] > range[1] || !allowed.get(id))
        continue;
      byId.set(id, (byId.get(id) || 0) + 1);
      total++;
    }
    return { byId, total };
  }, [points, allowed, range]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () => setRange(([a, b]) => [a, Math.min(duration, b + speed / 4)]),
      250,
    );
    return () => clearInterval(timer);
  }, [playing, speed, duration]);
  useEffect(() => {
    if (range[1] >= duration) play(false);
  }, [range, duration]);
  function windowRange(r: [number, number]) {
    play(false);
    setRange(r);
  }
  function download(csv = false) {
    const link = document.createElement("a");
    link.download =
      "deadheat-" +
      Math.floor(range[0]) +
      "-" +
      Math.ceil(range[1]) +
      (csv ? ".csv" : ".png");
    if (csv) {
      const rows = ["t,playerId,team,x,y,z"];
      for (const r of deaths ? data.deaths || [] : data.records)
        if (
          allowed.get(r.playerId) &&
          r.t >= range[0] &&
          r.t <= range[1] &&
          isInsideMap(r.x, r.y)
        )
          rows.push([r.t, r.playerId, r.team, r.x, r.y, r.z ?? ""].join(","));
      link.href = URL.createObjectURL(
        new Blob([rows.join("\n")], { type: "text/csv" }),
      );
    } else {
      const layers = frame.current!.querySelectorAll("canvas"),
        out = document.createElement("canvas");
      out.width = out.height = layers[0].width;
      const c = out.getContext("2d")!;
      c.fillStyle = "#080c12";
      c.fillRect(0, 0, out.width, out.height);
      layers.forEach((l) => c.drawImage(l, 0, 0));
      link.href = out.toDataURL();
    }
    link.click();
    if (csv) setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const [sideTab, setSideTab] = useState<"players" | "layers">("players");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const t = e.target as HTMLElement | null;
      if (t && /INPUT|SELECT|TEXTAREA|BUTTON/.test(t.tagName)) return;
      e.preventDefault();
      if (!playing && range[1] >= duration) setRange([range[0], range[0]]);
      play(!playing);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playing, range, duration]);
  return (
    <div className="viewer">
      <div className="viewer-stage">
        <div className="viewer-toolbar">
          <div className="viewer-title">
            <h2 title={name}>{name}</h2>
            <div className="meta-chips">
              <span className="chip">
                {data.meta.engine === "match_paths"
                  ? "Координаты из метаданных"
                  : "Демозапись"}
              </span>
              <span className="chip">{data.meta.mapName}</span>
              <span className="chip">{formatClock(duration)}</span>
              <span className="chip chip-accent">
                {counts.byId.size} из {players.length} игроков ·{" "}
                {num(counts.total)} {deaths ? "смертей" : "позиций"}
              </span>
            </div>
          </div>
          <div className="toolbar-row">
            <div className="segmented" role="group" aria-label="Режим отображения">
              {(["heat", "trails", "both", "compare"] as const).map((m, i) => (
                <button
                  key={m}
                  disabled={deaths && (m === "trails" || m === "both")}
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m);
                    if (m === "compare") select(players.map((p) => p.playerId));
                  }}
                >
                  {["Плотность", "Маршруты", "Оба слоя", "Команды"][i]}
                </button>
              ))}
            </div>
            <div className="toolbar-actions">
              <div className="segmented segmented--small" role="group" aria-label="Масштаб карты">
                {[1, 2, 3].map((z) => (
                  <button
                    key={z}
                    aria-pressed={zoom === z}
                    onClick={() => setZoom(z)}
                  >
                    {z}×
                  </button>
                ))}
              </div>
              <button className="tool-btn" onClick={() => download()} title="Скачать карту как PNG">
                <Download size={15} /> PNG
              </button>
              <button className="tool-btn" onClick={() => download(true)} title="Скачать выбранные точки как CSV">
                CSV
              </button>
            </div>
          </div>
        </div>

        {data.focus && (
          <div className="focus focus-compact">
            {subject ? (
              <>
                <span>
                  <b>{subject.playerName}</b> · {heroLabel(subject.hero)} ·{" "}
                  {data.focus.method === "steam"
                    ? "Совпадение по Steam ID"
                    : "Предположительно по герою"}
                </span>
                <button onClick={() => select([subject.playerId])}>
                  Только этот игрок
                </button>
              </>
            ) : (
              <span>Игрок не определён однозначно. Выбери его в списке кнопкой «Соло».</span>
            )}
          </div>
        )}

        <div
          ref={frame}
          className="map map-stage"
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            setOrigin(
              ((e.clientX - b.left) * 100) / b.width +
                "% " +
                ((e.clientY - b.top) * 100) / b.height +
                "%",
            );
          }}
        >
          <div
            className="map-zoom"
            style={{
              transform: "scale(" + zoom + ")",
              transformOrigin: origin,
            }}
          >
            <HeatmapCanvas
              layer={layer}
              markers={markers}
              alignment={alignment}
              points={points}
              allowedPlayers={allowed}
              allowedTeams={teams}
              timeRange={range}
              mode={mode === "compare" ? "heat" : mode}
              compare={mode === "compare"}
              opacity={opacity / 100}
              radius={radius}
              showSchematic={scheme}
              colorForPlayer={(id) =>
                PLAYER_COLORS[
                  Math.max(
                    0,
                    players.findIndex((p) => p.playerId === id),
                  ) % PLAYER_COLORS.length
                ]
              }
            />
          </div>
          {!counts.total && (
            <strong className="map-empty">Нет позиций в выбранном интервале</strong>
          )}
          {zoom > 1 && (
            <span className="map-zoom-hint">Нажми на участок карты — масштаб {zoom}×</span>
          )}
        </div>

        <div className="timeline-dock">
          <button
            className="primary play-btn"
            onClick={() => {
              if (!playing && range[1] >= duration)
                setRange([range[0], range[0]]);
              play(!playing);
            }}
            aria-label={playing ? "Пауза" : "Проиграть интервал"}
            title="Пробел — тоже играет / пауза"
          >
            {playing ? <Pause size={16} /> : <Play size={16} />}
            <span>{playing ? "Пауза" : "Проиграть"}</span>
          </button>
          <select
            className="speed-select"
            aria-label="Скорость"
            value={speed}
            onChange={(e) => setSpeed(+e.target.value)}
          >
            {[1, 5, 10, 30, 60].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
          <div className="timeline-main">
            <TimeRangeSlider
              duration={duration}
              range={range}
              histogram={hist}
              onChange={windowRange}
            />
          </div>
          <div className="timeline-quick">
            <button onClick={() => windowRange([0, duration])}>Весь матч</button>
            <button onClick={() => windowRange([0, Math.min(600, duration)])}>
              Первые 10 мин
            </button>
            <button
              onClick={() =>
                windowRange([Math.max(0, duration - 300), duration])
              }
            >
              Последние 5 мин
            </button>
          </div>
        </div>
      </div>

      <aside className="viewer-side">
        <div className="side-tabs" role="group" aria-label="Панель настроек">
          <button
            aria-pressed={sideTab === "players"}
            onClick={() => setSideTab("players")}
          >
            <Users size={15} /> Игроки
            <span className="side-badge">
              {ids.length}/{players.length}
            </span>
          </button>
          <button
            aria-pressed={sideTab === "layers"}
            onClick={() => setSideTab("layers")}
          >
            <Layers size={15} /> Карта и слои
            {deaths && <span className="side-dot" title="Сейчас показаны места смертей" />}
          </button>
        </div>

        <div className="side-scroll">
          {sideTab === "players" ? (
            <section className="side-section">
              <div className="side-section-head">
                <h3>Игроки</h3>
                <div className="mini-actions">
                  <button onClick={() => select(players.map((p) => p.playerId))}>
                    Все
                  </button>
                  <button onClick={() => select([])}>Снять</button>
                </div>
              </div>
              {[...teams].map((t) => {
                const group = players.filter((p) => p.team === t),
                  full = group.every((p) => ids.includes(p.playerId));
                return (
                  <div className="team-group" key={t}>
                    <button
                      className="team-toggle"
                      aria-pressed={full}
                      onClick={() =>
                        select(
                          players
                            .filter((p) =>
                              p.team === t ? !full : ids.includes(p.playerId),
                            )
                            .map((p) => p.playerId),
                        )
                      }
                    >
                      <span>{teamLabel(t)}</span>
                      <b>
                        {group.reduce(
                          (n, p) => n + (counts.byId.get(p.playerId) || 0),
                          0,
                        )}
                      </b>
                    </button>
                    {group.map((p) => (
                      <div className="person" key={p.playerId}>
                        <button
                          aria-pressed={ids.includes(p.playerId)}
                          onClick={() =>
                            select(
                              ids.includes(p.playerId)
                                ? ids.filter((i) => i !== p.playerId)
                                : [...ids, p.playerId],
                            )
                          }
                        >
                          <i
                            style={{
                              background:
                                PLAYER_COLORS[
                                  players.indexOf(p) % PLAYER_COLORS.length
                                ],
                            }}
                          />
                          <span>
                            {heroLabel(p.hero)} ·{" "}
                            {p.playerName || "#" + p.playerId}
                          </span>
                          <b>{counts.byId.get(p.playerId) || 0}</b>
                        </button>
                        <button
                          className="solo-btn"
                          onClick={() => select([p.playerId])}
                        >
                          Соло
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })}
            </section>
          ) : (
            <section className="side-section">
              <div className="side-section-head">
                <h3>Карта и слои</h3>
              </div>
              {mode !== "trails" && (
                <>
                  <div className={"legend " + (mode === "compare" ? "versus" : "")} />
                  <div className="legend-labels">
                    {mode === "compare" ? (
                      <>
                        Amber <span>Поровну</span> Sapphire
                      </>
                    ) : (
                      <>
                        Редко <span>Часто</span>
                      </>
                    )}
                  </div>
                  <p className="side-hint">
                    {mode === "compare"
                      ? "Цвет показывает, у какой команды больше отметок в зоне. Яркость зависит от их суммы."
                      : "Интенсивность относительно максимума в текущей выборке."}
                  </p>
                  <label>
                    Радиус · {radius} из 20
                    <input
                      type="range"
                      min="3"
                      max="20"
                      value={radius}
                      onChange={(e) => setRadius(+e.target.value)}
                    />
                  </label>
                  <label>
                    Непрозрачность · {opacity}%
                    <input
                      type="range"
                      min="10"
                      max="100"
                      value={opacity}
                      onChange={(e) => setOpacity(+e.target.value)}
                    />
                  </label>
                </>
              )}
              {mode !== "heat" && mode !== "compare" && (
                <p className="side-hint">
                  ○ Начало · ● Последняя позиция. Пропуски и резкие скачки
                  разрывают линию.
                </p>
              )}
              <label>
                Подложка
                <select
                  value={layer}
                  onChange={(e) => setLayer(e.target.value as Layer)}
                >
                  {Object.entries(layers).map(([id, title]) => (
                    <option key={id} value={id}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              {layer !== "minimap" && (
                <div className="toggle-row">
                  <button aria-pressed={scheme} onClick={() => setScheme(!scheme)}>
                    Зиплайны
                  </button>
                  <button aria-pressed={markers} onClick={() => setMarkers(!markers)}>
                    Объекты
                  </button>
                </div>
              )}
              {layer !== "minimap" && markers && (
                <p className="side-hint">$ Магазин · ↔ Телепорт · ◆ Урна · + Усиление</p>
              )}
              {layer.includes("tunnels") && (
                <p className="side-hint">
                  Тоннели показаны для ориентира. Позиции всех высот проецируются
                  на карту.
                </p>
              )}
              {!!data.deaths?.length && (
                <button
                  className="wide-toggle"
                  aria-pressed={deaths}
                  onClick={() => {
                    setDeaths(!deaths);
                    setMode("heat");
                  }}
                >
                  {deaths ? "Вернуть перемещения" : "Показать места смертей"}
                </button>
              )}
              <details className="adjust">
                <summary>Совмещение миникарты</summary>
                {["Размер фона", "Сдвиг по X", "Сдвиг по Y"].map((title, i) => (
                  <label key={title}>
                    {title} · {alignment[i]}%
                    <input
                      type="range"
                      min={i === 0 ? 75 : -15}
                      max={i === 0 ? 130 : 15}
                      step={0.5}
                      value={alignment[i]}
                      onChange={(e) =>
                        align(
                          alignment.map((x, j) =>
                            i === j ? Number(e.target.value) : x,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                <button onClick={() => align([100, 0, 0])}>Сбросить</button>
              </details>
            </section>
          )}

          <details className="diagnostics">
            <summary>Диагностика · {data.warnings.length} предупреждений</summary>
            <pre>{[...data.warnings, ...data.logs].join("\n")}</pre>
          </details>
        </div>
      </aside>
    </div>
  );
}
