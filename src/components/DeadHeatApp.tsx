"use client";

import { useCallback, useMemo, useState } from "react";
import { Activity, Clock3, Crosshair, FileUp, Gauge, MapPin, RotateCcw, Users } from "lucide-react";

import type { DemoMeta, PlayerInfo, MovementRecord } from "@/lib/types";
import { uploadDemo, UploadHttpError, type UploadProgress } from "@/lib/upload";
import HeatmapCanvas, { type HeatPoints, type ViewMode } from "@/components/HeatmapCanvas";
import { CollapsibleLog, DensityLegend, PlayerList, TeamToggles, TimeRangeSlider, ViewModeToggle, WarningsPanel, formatClock, PLAYER_COLORS } from "@/components/panels";
import { ErrorPanel, ParsingProgress, UploadZone, type UploadError, MAX_CLIENT_FILE_BYTES } from "@/components/upload";

type Phase = "idle" | "busy" | "ready" | "error";

interface DemoData {
  meta: DemoMeta;
  players: PlayerInfo[];
  records: MovementRecord[];
  warnings: string[];
  logs: string[];
}

export default function DeadHeatApp() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [fileName, setFileName] = useState("");
  const [fileBytes, setFileBytes] = useState(0);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [data, setData] = useState<DemoData | null>(null);
  const [error, setError] = useState<UploadError | null>(null);

  const [teams, setTeams] = useState<Map<number, boolean>>(new Map());
  const [excludedPlayers, setExcludedPlayers] = useState<Set<number>>(new Set());
  const [timeRange, setTimeRange] = useState<[number, number]>([0, 0]);
  const [viewMode, setViewMode] = useState<ViewMode>("both");
  const [showSchematic, setShowSchematic] = useState(false);

  const reset = useCallback(() => {
    setPhase("idle");
    setData(null);
    setError(null);
    setProgress(null);
    setExcludedPlayers(new Set());
    setTeams(new Map());
  }, []);

  const upload = useCallback(async (file: File) => {
    setFileName(file.name);
    setFileBytes(file.size);
    setError(null);
    setProgress(null);

    if (!file.name.toLowerCase().endsWith(".dem")) {
      setError({
        code: "WRONG_EXTENSION",
        message: "Wrong file type — please upload a .dem replay file.",
        details: [`Received: "${file.name}". Only Valve Source 2 .dem replays are accepted.`],
        logs: [],
      });
      setPhase("error");
      return;
    }

    if (file.size === 0) {
      setError({
        code: "EMPTY_FILE",
        message: "The file is empty.",
        details: ["Received a 0-byte file."],
        logs: [],
      });
      setPhase("error");
      return;
    }

    if (file.size > MAX_CLIENT_FILE_BYTES) {
      setError({
        code: "FILE_TOO_LARGE",
        message: `File too large (${(file.size / 1024 / 1024).toFixed(0)} MiB). Maximum is 512 MiB.`,
        details: ["Trimmed or partial demo files are not supported."],
        logs: [],
      });
      setPhase("error");
      return;
    }

    setPhase("busy");

    try {
      const json = await uploadDemo(file, setProgress);

      if (!json.ok) {
        setError(json.error);
        setPhase("error");
        return;
      }

      setData({ meta: json.meta, players: json.players, records: json.records, warnings: json.warnings, logs: json.logs });

      const uniqueTeams = [...new Set(json.players.map((p: PlayerInfo) => p.team))].sort();
      setTeams(new Map(uniqueTeams.map((t) => [t, true] as const)));
      setExcludedPlayers(new Set());

      const maxT = json.records.length > 0 ? Math.max(...json.records.map((r: MovementRecord) => r.t)) : json.meta.durationSeconds;
      setTimeRange([0, Math.ceil(maxT)]);

      setPhase("ready");
    } catch (e) {
      if (e instanceof UploadHttpError) {
        setError({
          code: `HTTP_${e.status}`,
          message: "The server answered with a non-JSON error response.",
          details: [
            `HTTP status: ${e.status}.`,
            e.bodySnippet ? `Body preview: "${e.bodySnippet}"` : "Empty body.",
            "This usually means a gateway/proxy rejected the request — chunked upload retries automatically, so a second attempt may help.",
          ],
          logs: [],
        });
      } else {
        setError({
          code: "NETWORK_ERROR",
          message: "Could not reach the parsing service.",
          details: [e instanceof Error ? e.message : String(e)],
          logs: [],
        });
      }
      setPhase("error");
    }
  }, []);

  const points: HeatPoints | null = useMemo(() => {
    if (!data) return null;
    const n = data.records.length;
    const p: HeatPoints = {
      count: n,
      t: new Float32Array(n),
      x: new Float32Array(n),
      y: new Float32Array(n),
      playerId: new Int32Array(n),
      team: new Uint8Array(n),
    };
    for (let i = 0; i < n; i++) {
      const r = data.records[i];
      p.t[i] = r.t;
      p.x[i] = r.x;
      p.y[i] = r.y;
      p.playerId[i] = r.playerId;
      p.team[i] = r.team;
    }
    return p;
  }, [data]);

  const histogram = useMemo(() => {
    if (!data) return [];
    const bins = 96;
    const out = new Array<number>(bins).fill(0);
    const maxT = Math.max(1e-6, ...data.records.map((r) => r.t));
    for (const r of data.records) out[Math.min(bins - 1, Math.floor((r.t / maxT) * bins))]++;
    return out;
  }, [data]);

  const sortedPlayers = useMemo(() => {
    if (!data) return [];
    return [...data.players].sort((a, b) => a.team - b.team || b.recordCount - a.recordCount);
  }, [data]);

  const allowedPlayers = useMemo(() => {
    const map = new Map<number, boolean>();
    for (const p of sortedPlayers) map.set(p.playerId, !excludedPlayers.has(p.playerId));
    return map;
  }, [sortedPlayers, excludedPlayers]);

  const allowedTeams = useMemo(() => new Set([...teams.entries()].filter(([, on]) => on).map(([t]) => t)), [teams]);

  const colorForPlayer = useCallback(
    (playerId: number) => {
      const idx = sortedPlayers.findIndex((p) => p.playerId === playerId);
      return PLAYER_COLORS[Math.max(idx, 0) % PLAYER_COLORS.length];
    },
    [sortedPlayers]
  );

  const visiblePlayerCount = useMemo(
    () => sortedPlayers.filter((p) => allowedPlayers.get(p.playerId) !== false && allowedTeams.has(p.team)).length,
    [sortedPlayers, allowedPlayers, allowedTeams]
  );

  const toggleTeam = useCallback(
    (team: number) => setTeams((prev) => new Map(prev).set(team, !prev.get(team))),
    []
  );

  const togglePlayer = useCallback((playerId: number) => {
    setExcludedPlayers((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) next.delete(playerId);
      else next.add(playerId);
      return next;
    });
  }, []);

  const toggleAllPlayers = useCallback(
    (exclude: boolean) => {
      setExcludedPlayers((prev) => {
        const next = new Set(prev);
        for (const p of sortedPlayers) {
          if (exclude) next.add(p.playerId);
          else next.delete(p.playerId);
        }
        return next;
      });
    },
    [sortedPlayers]
  );

  return (
    <div className="flex min-h-screen flex-col">
      {/* ------------------------------- header ------------------------------- */}
      <header className="border-b border-white/10 bg-black/30">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Crosshair className="h-5 w-5 text-amber-300" strokeWidth={1.75} />
            <span className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-100">
              DEAD<span className="text-amber-300">HEAT</span>
            </span>
            <span className="hidden font-mono text-[9px] tracking-[0.2em] text-zinc-600 sm:inline">
              DEADLOCK MOVEMENT VISUALIZER · @DEADEMX/ENGINE
            </span>
          </div>

          {phase === "ready" && data && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[10px] tracking-[0.15em] text-zinc-400">
              <StatChip icon={<MapPin className="h-3 w-3" />} label={data.meta.mapName ?? "UNKNOWN MAP"} />
              <StatChip icon={<Clock3 className="h-3 w-3" />} label={`${formatClock(data.meta.durationSeconds)} MIN`} />
              <StatChip icon={<Gauge className="h-3 w-3" />} label={`${data.meta.tickRate} TPS · 1/${data.meta.sampleIntervalTicks} TICKS`} />
              <StatChip icon={<Activity className="h-3 w-3" />} label={`${data.meta.positionsParsed.toLocaleString()} POSITIONS`} accent />
              <StatChip icon={<Users className="h-3 w-3" />} label={`${data.meta.playersTracked} PLAYERS`} />
            </div>
          )}

          {phase !== "idle" && (
            <button
              onClick={reset}
              className="ml-auto flex items-center gap-2 border border-white/15 px-3 py-1.5 font-mono text-[10px] tracking-[0.2em] text-zinc-300 transition-colors hover:border-amber-300/50 hover:text-amber-200"
            >
              <RotateCcw className="h-3 w-3" /> NEW DEMO
            </button>
          )}
        </div>
      </header>

      {/* -------------------------------- main -------------------------------- */}
      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col px-4 py-6 sm:px-6">
        {phase === "idle" && (
          <section className="grid flex-1 place-items-center">
            <div className="w-full">
              <div className="mb-10 text-center">
                <h1 className="text-4xl font-bold tracking-tight text-zinc-100 sm:text-6xl">
                  Every rotation, <span className="text-amber-300">rendered.</span>
                </h1>
                <p className="mx-auto mt-4 max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
                  Upload a real Deadlock <span className="font-mono text-zinc-200">.dem</span> replay. We parse the Source 2
                  stream with <span className="font-mono text-amber-200/90">@deademx/engine</span>, sample every tracked
                  player's position once per second, and build a true movement heatmap. No mock data — ever.
                </p>
              </div>
              <UploadZone onFile={upload} />
              <div className="mt-8 grid gap-3 text-center sm:grid-cols-3">
                <Feature icon={<FileUp className="h-4 w-4" />} title="REAL DEMOS ONLY" text="Validates the PBDEMS2 Source 2 header and reject anything else with explicit errors." />
                <Feature icon={<Gauge className="h-4 w-4" />} title="TICK-ACCURATE" text="Entity walking over CCitadelPlayerPawn objects; sampled once per second of server time." />
                <Feature icon={<Activity className="h-4 w-4" />} title="FULL DIAGNOSTICS" text="Every parse ships its engine log — collapsible diagnostics when something's off." />
              </div>
            </div>
          </section>
        )}

        {phase === "busy" && (
          <section className="grid flex-1 place-items-center">
            <ParsingProgress fileName={fileName} fileBytes={fileBytes} progress={progress} />
          </section>
        )}

        {phase === "error" && error && (
          <section className="grid flex-1 place-items-center">
            <ErrorPanel error={error} onReset={reset} />
          </section>
        )}

        {phase === "ready" && data && points && (
          <section className="grid flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            {/* map + timeline */}
            <div className="flex min-w-0 flex-col gap-4">
              <div className="relative aspect-square w-full overflow-hidden border border-white/10 bg-[#07090d]">
                <HeatmapCanvas
                  points={points}
                  allowedPlayers={allowedPlayers}
                  allowedTeams={allowedTeams}
                  timeRange={timeRange}
                  mode={viewMode}
                  colorForPlayer={colorForPlayer}
                  showSchematic={showSchematic}
                />
                <div className="pointer-events-none absolute left-3 top-3 font-mono text-[9px] tracking-[0.25em] text-zinc-500">
                  {data.meta.mapName?.toUpperCase() ?? "DL_MIDTOWN"} · TOP-DOWN
                </div>
                <div className="pointer-events-none absolute bottom-3 right-3 font-mono text-[9px] tracking-[0.25em] text-zinc-600">
                  {viewMode === "heat" ? "DENSITY" : viewMode === "trails" ? "ROUTES" : "DENSITY + ROUTES"} · 21,200 WU ACROSS
                </div>
              </div>

              <div className="border border-white/10 bg-white/[0.02] p-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[10px] tracking-[0.22em] text-zinc-500">
                    TIMELINE · ACTIVITY HISTOGRAM
                  </span>
                  <span className="font-mono text-[10px] tracking-[0.15em] text-zinc-600">
                    {formatClock(timeRange[0])} — {formatClock(timeRange[1])}
                  </span>
                </div>
                <TimeRangeSlider duration={Math.max(data.meta.durationSeconds, 1)} range={timeRange} onChange={setTimeRange} histogram={histogram} />
              </div>
            </div>

            {/* sidebar */}
            <aside className="flex min-w-0 flex-col gap-4">
              <div className="border border-white/10 bg-white/[0.02] p-4">
                <div className="mb-3 font-mono text-[10px] tracking-[0.22em] text-zinc-500">VIEW</div>
                <ViewModeToggle mode={viewMode} onChange={setViewMode} />
                {viewMode !== "heat" && (
                  <p className="mt-2 font-mono text-[9px] leading-relaxed tracking-[0.12em] text-zinc-600">
                    ROUTES SMOOTHED THROUGH 1 HZ SAMPLES · ○ START · ● LAST POSITION · BREAKS = DEATH / RESPAWN
                  </p>
                )}
                {visiblePlayerCount > 4 && viewMode !== "heat" && (
                  <p className="mt-1.5 font-mono text-[9px] tracking-[0.12em] text-amber-300/60">
                    TIP: SELECT 1–2 PLAYERS FOR A READABLE ROUTE
                  </p>
                )}
              </div>

              <div className="border border-white/10 bg-white/[0.02] p-4">
                <div className="mb-3 font-mono text-[10px] tracking-[0.22em] text-zinc-500">TEAMS</div>
                <TeamToggles teams={teams} onToggle={toggleTeam} />
              </div>

              <div className="border border-white/10 bg-white/[0.02] p-4">
                <div className="mb-3 font-mono text-[10px] tracking-[0.22em] text-zinc-500">PLAYERS</div>
                <div className="max-h-[380px] overflow-y-auto pr-1">
                  <PlayerList players={sortedPlayers} excluded={excludedPlayers} onToggle={togglePlayer} onToggleAll={toggleAllPlayers} />
                </div>
              </div>

              <div className="border border-white/10 bg-white/[0.02] p-4">
                <DensityLegend />
              </div>

              <div className="border border-white/10 bg-white/[0.02] p-4">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-mono text-[10px] tracking-[0.22em] text-zinc-500">MAP LAYERS</span>
                  <button
                    onClick={() => setShowSchematic(!showSchematic)}
                    className={`font-mono text-[9px] tracking-widest px-1.5 py-0.5 border ${
                      showSchematic ? "border-amber-400/50 text-amber-300" : "border-zinc-700 text-zinc-600"
                    }`}
                  >
                    SCHEMATIC {showSchematic ? "ON" : "OFF"}
                  </button>
                </div>
                <p className="text-[10px] leading-relaxed text-zinc-500">
                  Image: <code className="text-zinc-300">public/map/minimap.png</code>. Replace this file to use a custom background.
                </p>
              </div>

              {data.warnings.length > 0 && <WarningsPanel warnings={data.warnings} />}

              <CollapsibleLog logs={data.logs} />
            </aside>
          </section>
        )}
      </main>

      <footer className="border-t border-white/5 py-4">
        <p className="text-center font-mono text-[9px] tracking-[0.3em] text-zinc-700">
          PARSING PIPELINE: .DEM → @DEADEMX/ENGINE → HEATMAP · NO SYNTHETIC DATA
        </p>
      </footer>
    </div>
  );
}

function StatChip({ icon, label, accent }: { icon: React.ReactNode; label: string; accent?: boolean }) {
  return (
    <span className={`flex items-center gap-1.5 border px-2 py-1 ${accent ? "border-amber-300/30 bg-amber-400/[0.06] text-amber-200" : "border-white/10 bg-white/[0.03]"}`}>
      {icon}
      {label}
    </span>
  );
}

function Feature({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="border border-white/10 bg-white/[0.02] p-4">
      <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center border border-amber-300/30 bg-amber-400/[0.06] text-amber-300">{icon}</div>
      <p className="font-mono text-[10px] tracking-[0.25em] text-zinc-300">{title}</p>
      <p className="mt-2 text-xs leading-relaxed text-zinc-500">{text}</p>
    </div>
  );
}
