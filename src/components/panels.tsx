"use client";

import type { PlayerInfo } from "@/lib/types";
import { CheckCircle2, Circle, Flame, TerminalSquare, Users } from "lucide-react";
import { useMemo } from "react";

export const PLAYER_COLORS = [
  "#f8b73c", "#3fd0f0", "#f0563f", "#8b5cf6", "#34d399", "#f472b6",
  "#a3e635", "#fb923c", "#22d3ee", "#e879f9", "#fde047", "#94a3b8",
];

export const TEAM_META: Record<number, { label: string; color: string }> = {
  2: { label: "AMBER", color: "#f8b73c" },
  3: { label: "SAPPHIRE", color: "#3fb8f0" },
};

export function teamLabel(team: number) {
  return TEAM_META[team]?.label ?? `TEAM ${team}`;
}

export function teamColor(team: number) {
  return TEAM_META[team]?.color ?? "#9ca3af";
}

export function formatClock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* -------------------------------- view mode ------------------------------- */

const VIEW_MODES = [
  { id: "heat", label: "HEATMAP", hint: "density" },
  { id: "trails", label: "ROUTES", hint: "movement paths" },
  { id: "both", label: "BOTH", hint: "density + paths" },
] as const;

export function ViewModeToggle({
  mode,
  onChange,
}: {
  mode: "heat" | "trails" | "both";
  onChange: (mode: "heat" | "trails" | "both") => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {VIEW_MODES.map((m) => {
        const active = mode === m.id;
        return (
          <button
            key={m.id}
            onClick={() => onChange(m.id)}
            title={m.hint}
            className={`border px-2 py-2 font-mono text-[10px] tracking-[0.14em] transition-all ${
              active
                ? "border-amber-300/60 bg-amber-400/10 text-amber-200"
                : "border-white/10 bg-transparent text-zinc-500 hover:border-white/25 hover:text-zinc-300"
            }`}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------- teams --------------------------------- */

export function TeamToggles({ teams, onToggle }: { teams: Map<number, boolean>; onToggle: (team: number) => void }) {
  return (
    <div className="flex gap-2">
      {[...teams.entries()].map(([team, on]) => (
        <button
          key={team}
          onClick={() => onToggle(team)}
          className={`flex-1 border px-3 py-2 font-mono text-[11px] tracking-[0.18em] transition-all ${
            on
              ? "border-white/25 bg-white/[0.06] text-zinc-100"
              : "border-white/10 bg-transparent text-zinc-600 hover:text-zinc-400"
          }`}
          style={on ? { boxShadow: `inset 3px 0 0 ${teamColor(team)}` } : undefined}
        >
          {teamLabel(team)}
          <span className="block text-[9px] tracking-[0.1em] opacity-60">{on ? "VISIBLE" : "HIDDEN"}</span>
        </button>
      ))}
    </div>
  );
}

/* --------------------------------- players -------------------------------- */

export function PlayerList({
  players,
  excluded,
  onToggle,
  onToggleAll,
}: {
  players: PlayerInfo[];
  excluded: ReadonlySet<number>;
  onToggle: (playerId: number) => void;
  onToggleAll: (exclude: boolean) => void;
}) {
  const activeCount = useMemo(() => players.filter((p) => !excluded.has(p.playerId)).length, [players, excluded]);

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[10px] tracking-[0.22em] text-zinc-500">
          {activeCount}/{players.length} VISIBLE
        </span>
        <div className="flex gap-1">
          <button onClick={() => onToggleAll(false)} className="px-2 py-0.5 font-mono text-[10px] tracking-widest text-zinc-400 transition-colors hover:text-amber-300">
            ALL
          </button>
          <button onClick={() => onToggleAll(true)} className="px-2 py-0.5 font-mono text-[10px] tracking-widest text-zinc-400 transition-colors hover:text-amber-300">
            NONE
          </button>
        </div>
      </div>
      <ul className="space-y-px">
        {players.map((p, i) => {
          const excludedNow = excluded.has(p.playerId);
          const color = PLAYER_COLORS[i % PLAYER_COLORS.length];
          return (
            <li key={p.playerId}>
              <button
                onClick={() => onToggle(p.playerId)}
                className={`group flex w-full items-center gap-2.5 border-l-2 px-2.5 py-1.5 text-left transition-all ${
                  excludedNow ? "border-transparent opacity-35 hover:opacity-70" : "bg-white/[0.03] hover:bg-white/[0.07]"
                }`}
                style={excludedNow ? undefined : { borderColor: color }}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: color, boxShadow: excludedNow ? "none" : `0 0 8px ${color}` }}
                />
                <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-200">
                  {p.playerName || `PLAYER ${p.playerId}`}
                </span>
                {p.hero !== null && <span className="font-mono text-[10px] text-zinc-500">H{p.hero}</span>}
                <span className="h-3 w-1.5" style={{ backgroundColor: teamColor(p.team) }} />
                {excludedNow ? (
                  <Circle className="h-3.5 w-3.5 text-zinc-600" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" style={{ color }} />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* -------------------------------- timeline -------------------------------- */

export function TimeRangeSlider({
  duration,
  range,
  onChange,
  histogram,
}: {
  duration: number;
  range: [number, number];
  onChange: (range: [number, number]) => void;
  histogram: number[];
}) {
  const max = Math.max(duration, 1);
  const steps = 1000;
  const [lo, hi] = range;
  const histMax = Math.max(...histogram, 1);

  return (
    <div>
      <div className="relative h-10 w-full overflow-hidden border border-white/10 bg-black/40">
        <div className="absolute inset-0 flex items-end gap-px px-px pb-px">
          {histogram.map((v, i) => {
            const midT = ((i + 0.5) / histogram.length) * max;
            const inRange = midT >= lo && midT <= hi;
            return (
              <div
                key={i}
                className={`flex-1 ${inRange ? "bg-amber-400/70" : "bg-zinc-700/40"}`}
                style={{ height: `${Math.max(4, (v / histMax) * 100)}%` }}
              />
            );
          })}
        </div>
      </div>
      <div className="relative mt-1 h-6">
        <input
          aria-label="Начало интервала" type="range"
          min={0}
          max={steps}
          value={Math.round((lo / max) * steps)}
          onChange={(e) => {
            const v = (Number(e.target.value) / steps) * max;
            if (v < hi - max / steps * 5) onChange([v, hi]);
          }}
          className="dual-range"
        />
        <input
          aria-label="Конец интервала" type="range"
          min={0}
          max={steps}
          value={Math.round((hi / max) * steps)}
          onChange={(e) => {
            const v = (Number(e.target.value) / steps) * max;
            if (v > lo + (max / steps) * 5) onChange([lo, v]);
          }}
          className="dual-range"
        />
      </div>
      <div className="flex justify-between font-mono text-[10px] tracking-[0.15em] text-zinc-500">
        <span className="text-amber-300">{formatClock(lo)}</span>
        <span>
          Интервал {formatClock(hi - lo)} / {formatClock(max)}
        </span>
        <span className="text-cyan-300">{formatClock(hi)}</span>
      </div>
    </div>
  );
}

/* --------------------------------- legend --------------------------------- */

export function DensityLegend() {
  return (
    <div>
      <div className="flex items-center gap-2 text-zinc-500">
        <Flame className="h-3.5 w-3.5" />
        <span className="font-mono text-[10px] tracking-[0.22em]">MOVEMENT DENSITY</span>
      </div>
      <div
        className="mt-2 h-2.5 w-full"
        style={{
          background: "linear-gradient(90deg, rgba(10,16,40,0) 0%, #1e3ab2 18%, #7c3aed 38%, #f59e0b 62%, #ffd680 85%, #fff8dc 100%)",
        }}
      />
      <div className="mt-1 flex justify-between font-mono text-[9px] tracking-[0.2em] text-zinc-600">
        <span>COLD</span>
        <span>SAMPLED @ 1HZ</span>
        <span>HOT</span>
      </div>
    </div>
  );
}

/* ------------------------------ engine diagnostics ------------------------ */

export function CollapsibleLog({ logs, label = "ENGINE LOG" }: { logs: string[]; label?: string }) {
  if (logs.length === 0) return null;
  return (
    <details className="group border border-white/10 bg-black/40">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 font-mono text-[10px] tracking-[0.2em] text-zinc-500 transition-colors hover:text-zinc-300">
        <TerminalSquare className="h-3.5 w-3.5" />
        {label} ({logs.length} LINES)
        <span className="ml-auto text-zinc-600 group-open:rotate-90">▸</span>
      </summary>
      <pre className="max-h-56 overflow-auto border-t border-white/10 p-3 font-mono text-[10px] leading-relaxed text-zinc-400">
        {logs.join("\n")}
      </pre>
    </details>
  );
}

export function WarningsPanel({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="border border-amber-300/20 bg-amber-400/[0.04] p-3">
      <div className="mb-1 flex items-center gap-2 font-mono text-[10px] tracking-[0.22em] text-amber-300/90">
        <Users className="h-3.5 w-3.5" /> PARSER NOTES
      </div>
      <ul className="space-y-1 text-[11px] leading-relaxed text-amber-200/70">
        {warnings.map((w, i) => (
          <li key={i}>— {w}</li>
        ))}
      </ul>
    </div>
  );
}
