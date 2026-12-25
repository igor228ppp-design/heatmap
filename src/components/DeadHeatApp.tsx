"use client";
import { useEffect, useState, useMemo, useRef } from "react";
import {
  Crosshair,
  Download,
  Upload,
  LogOut,
  Trash2,
  ArrowRight,
  Play,
  Pause,
} from "lucide-react";
import type { ParseSuccessResponse as Demo } from "@/lib/types";
import { uploadDemo } from "@/lib/upload";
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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const json = await res.json();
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
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось выполнить запрос");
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
    <>
      <header>
        <div className="wrap bar">
          <strong>
            <Crosshair size={24} /> DEAD<span>HEAT</span>
          </strong>
          {me && (
            <>
              {demo && (
                <button onClick={() => setDemo(undefined)}>← К матчам</button>
              )}
              <small className="push">
                {me.login} {me.admin ? "· Администратор" : ""}
              </small>
              <button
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
      <main className="wrap">
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">{busy}</p>}
        {!hub ? (
          <p>Подключение…</p>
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
            </div>
            <form
              className="box login"
              onSubmit={(e) => {
                e.preventDefault();
                const fields = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                run("Входим…", async () => {
                  await request("hub", {
                    ...fields,
                    action: reg ? "register" : "login",
                  });
                });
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
            </form>
          </div>
        ) : (
          <>
            {demo && <Viewer data={demo} name={name} />}
            <div hidden={!!demo}>
              <small>DEADLOCK / {me.admin ? "УПРАВЛЕНИЕ" : "МОИ МАТЧИ"}</small>
              <h1>Разбор матча</h1>
              <SteamPanel
                user={me.id}
                busy={!!busy}
                status={setBusy}
                run={run}
                open={(d, n) => {
                  setDemo(d);
                  setName(n);
                  window.scrollTo(0, 0);
                }}
              />
              <details className="manual">
                <summary>Загрузить локальную запись</summary>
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
                  <Upload size={30} />
                  <h2>Перетащи демку сюда</h2>
                  <span>Выбрать файл .dem · до 1 ГиБ</span>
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
              <p>
                Администратор видит запросы, имена файлов и отчёты. Историю
                можно удалить. Для некоторых матчей запись недоступна.
              </p>
              <h2>{me.admin ? "Активность пользователей" : "История"}</h2>
              <div className="line filters">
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
              <div className="stats">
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
                  <div key={k}>
                    {k}
                    <b>{num(v)}</b>
                  </div>
                ))}
              </div>
              <div className="scroll">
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
              {!hub.rows.length && <p>Записей нет</p>}
              <div className="line">
                <button disabled={!page} onClick={() => setPage(page - 1)}>
                  Назад
                </button>
                {page + 1}
                <button
                  disabled={(page + 1) * 20 >= hub.stats.total}
                  onClick={() => setPage(page + 1)}
                >
                  Далее
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </>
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
  return (
    <>
      <div className="bar">
        <h2 className="title">{name}</h2>
        <button className="push" onClick={() => download()}>
          <Download size={15} />
          PNG
        </button>
        <button onClick={() => download(true)}>CSV</button>
      </div>
      {data.focus && (
        <div className="focus">
          {subject ? (
            <>
              {subject.playerName} · {heroLabel(subject.hero)} ·{" "}
              {data.focus.method === "steam"
                ? "Совпадение по Steam ID"
                : "Предположительно по герою"}{" "}
              <button onClick={() => select([subject.playerId])}>
                Только этот игрок
              </button>
            </>
          ) : (
            "Игрок не определён однозначно. Выбери его в списке кнопкой «Соло»."
          )}
        </div>
      )}
      <p>
        {data.meta.engine === "match_paths"
          ? "Координаты из метаданных"
          : "Демозапись"}{" "}
        · {data.meta.mapName} · {formatClock(duration)} · {counts.byId.size} из{" "}
        {players.length} игроков в интервале · {num(counts.total)}{" "}
        {deaths ? "смертей" : "позиций"}
      </p>
      <div className="workspace">
        <section>
          <div className="line tabs">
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
          <div
            ref={frame}
            className="map"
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
              style={{
                width: "100%",
                height: "100%",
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
              <strong>Нет позиций в выбранном интервале</strong>
            )}
          </div>
          <div className="line">
            <small>Масштаб</small>
            {[1, 2, 3].map((z) => (
              <button
                key={z}
                aria-pressed={zoom === z}
                onClick={() => setZoom(z)}
              >
                {z}×
              </button>
            ))}
            {zoom > 1 && <span>Нажми на участок для приближения</span>}
          </div>
          <div className="box">
            <div className="line">
              <button
                className="primary"
                onClick={() => {
                  if (!playing && range[1] >= duration)
                    setRange([range[0], range[0]]);
                  play(!playing);
                }}
              >
                {playing ? <Pause size={15} /> : <Play size={15} />}
                {playing ? "Пауза" : "Проиграть"}
              </button>
              <select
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
              <button onClick={() => windowRange([0, duration])}>
                Весь матч
              </button>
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
            <TimeRangeSlider
              duration={duration}
              range={range}
              histogram={hist}
              onChange={windowRange}
            />
          </div>
        </section>
        <aside>
          <section className="box">
            <h2>Слои карты</h2>
            {mode !== "trails" && (
              <>
                <div
                  className={"legend " + (mode === "compare" ? "versus" : "")}
                />
                <div className="bar">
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
                <p>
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
              <p>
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
              <>
                <button
                  aria-pressed={scheme}
                  onClick={() => setScheme(!scheme)}
                >
                  Зиплайны
                </button>{" "}
                <button
                  aria-pressed={markers}
                  onClick={() => setMarkers(!markers)}
                >
                  Объекты
                </button>
                {markers && <p>$ Магазин · ↔ Телепорт · ◆ Урна · + Усиление</p>}
              </>
            )}
            {layer.includes("tunnels") && (
              <p>
                Тоннели показаны для ориентира. Позиции всех высот проецируются
                на карту.
              </p>
            )}
            {!!data.deaths?.length && (
              <div>
                <button
                  aria-pressed={deaths}
                  onClick={() => {
                    setDeaths(!deaths);
                    setMode("heat");
                  }}
                >
                  {deaths ? "Вернуть перемещения" : "Показать места смертей"}
                </button>
              </div>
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
          <section className="box">
            <div className="bar">
              <h2>Игроки</h2>
              <button onClick={() => select(players.map((p) => p.playerId))}>
                Все
              </button>
              <button onClick={() => select([])}>Снять</button>
            </div>
            {[...teams].map((t) => {
              const group = players.filter((p) => p.team === t),
                full = group.every((p) => ids.includes(p.playerId));
              return (
                <div key={t}>
                  <button
                    className="team"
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
                    {teamLabel(t)} ·{" "}
                    {group.reduce(
                      (n, p) => n + (counts.byId.get(p.playerId) || 0),
                      0,
                    )}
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
                            background: PLAYER_COLORS[players.indexOf(p) % 12],
                          }}
                        />
                        <span>
                          {heroLabel(p.hero)} ·{" "}
                          {p.playerName || "#" + p.playerId}
                        </span>
                        <b>{counts.byId.get(p.playerId) || 0}</b>
                      </button>
                      <button onClick={() => select([p.playerId])}>Соло</button>
                    </div>
                  ))}
                </div>
              );
            })}
          </section>
          <details className="box">
            <summary>
              Диагностика · {data.warnings.length} предупреждений
            </summary>
            <pre>{[...data.warnings, ...data.logs].join("\n")}</pre>
          </details>
        </aside>
      </div>
    </>
  );
}
