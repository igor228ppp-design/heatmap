"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, FileWarning, FileUp, Loader2, RotateCcw, ShieldCheck, Waypoints, ScanSearch } from "lucide-react";

export interface UploadError {
  code: string;
  message: string;
  details: string[];
  logs: string[];
}

const ACCEPT = ".dem";
export const MAX_CLIENT_FILE_BYTES = 1024 * 1024 * 1024;

export function UploadZone({ onFile, disabled }: { onFile: (file: File) => void; disabled?: boolean }) {
  const [drag, setDrag] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDrag(false);
      if (disabled) return;
      const file = e.dataTransfer.files?.[0];
      if (file) onFile(file);
    },
    [onFile, disabled]
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      className={`group relative mx-auto w-full max-w-2xl cursor-pointer border-2 border-dashed px-8 py-16 text-center transition-all sm:py-24 ${
        drag
          ? "scale-[1.01] border-amber-300 bg-amber-400/[0.06]"
          : "border-zinc-700 bg-white/[0.02] hover:border-amber-400/60 hover:bg-white/[0.04]"
      } ${disabled ? "pointer-events-none opacity-40" : ""}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />

      {/* corner brackets */}
      <span className="absolute left-2 top-2 h-4 w-4 border-l-2 border-t-2 border-amber-400/50" />
      <span className="absolute right-2 top-2 h-4 w-4 border-r-2 border-t-2 border-amber-400/50" />
      <span className="absolute bottom-2 left-2 h-4 w-4 border-b-2 border-l-2 border-amber-400/50" />
      <span className="absolute bottom-2 right-2 h-4 w-4 border-b-2 border-r-2 border-amber-400/50" />

      <div className="relative mx-auto mb-6 grid h-20 w-20 place-items-center">
        <span className={`absolute inset-0 rounded-full border border-amber-400/30 ${drag ? "animate-ping" : "animate-pulse"}`} />
        <span className="absolute inset-2 rounded-full border border-cyan-400/20" />
        <Crosshair className="h-9 w-9 text-amber-300 transition-transform duration-500 group-hover:rotate-90" strokeWidth={1.5} />
      </div>

      <p className="font-mono text-[11px] tracking-[0.3em] text-amber-300/90">DROP .DEM REPLAY HERE</p>
      <p className="mt-2 text-sm text-zinc-400">
        or <span className="text-zinc-100 underline underline-offset-4">browse files</span>
      </p>
      <p className="mt-6 font-mono text-[10px] tracking-wider text-zinc-600">
        SOURCE 2 REPLAY · PARSED LOCALLY BY @DEADEMX/ENGINE · NO SAMPLE DATA
      </p>
    </div>
  );
}

const PARSE_STEPS = [
  "VALIDATING SOURCE 2 HEADER",
  "READING DEMO STREAM PACKETS",
  "WALKING CITADEL ENTITIES",
  "SAMPLING POSITIONS @ 1HZ",
  "BUILDING MOVEMENT CLOUD",
];

export interface UploadProgressInfo {
  phase: "uploading" | "finalizing";
  uploadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  chunkCount: number;
}

export function ParsingProgress({
  fileName,
  fileBytes,
  progress,
}: {
  fileName: string;
  fileBytes: number;
  progress?: UploadProgressInfo | null;
}) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setStep((s) => Math.min(s + 1, PARSE_STEPS.length - 1)), 2600);
    return () => clearInterval(timer);
  }, []);

  const percent = progress ? Math.round((progress.uploadedBytes / Math.max(progress.totalBytes, 1)) * 100) : null;
  const uploading = progress !== null && progress !== undefined && progress.phase === "uploading" && percent !== null && percent < 100;

  return (
    <div className="mx-auto w-full max-w-2xl border border-white/10 bg-white/[0.02] px-6 py-10 sm:px-10">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-zinc-200">{fileName}</p>
          <p className="mt-0.5 font-mono text-[10px] tracking-wider text-zinc-500">
            {(fileBytes / 1024 / 1024).toFixed(1)} MIB ·{" "}
            {uploading
              ? `UPLOADING CHUNK ${progress!.chunkIndex}/${progress!.chunkCount}`
              : progress?.phase === "finalizing"
                ? "PARSING ON @DEADEMX/ENGINE"
                : "SENT TO @DEADEMX/ENGINE"}
          </p>
        </div>
        <Loader2 className="h-6 w-6 animate-spin text-amber-300" />
      </div>

      {percent !== null && (
        <div className="mt-4">
          <div className="flex justify-between font-mono text-[10px] tracking-[0.15em] text-zinc-500">
            <span>{uploading ? `${(progress!.uploadedBytes / 1024 / 1024).toFixed(0)} / ${(progress!.totalBytes / 1024 / 1024).toFixed(0)} MIB` : "UPLOAD COMPLETE — PARSING…"}</span>
            <span className="text-amber-300">{percent}%</span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-amber-300 transition-[width] duration-200"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}

      <div className="mt-8 space-y-2.5">
        {PARSE_STEPS.map((label, i) => {
          const state = i < step ? "done" : i === step ? "active" : "wait";
          return (
            <div key={label} className="flex items-center gap-3">
              {state === "done" ? (
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              ) : state === "active" ? (
                <ScanSearch className="h-4 w-4 animate-pulse text-amber-300" />
              ) : (
                <Waypoints className="h-4 w-4 text-zinc-700" />
              )}
              <span
                className={`font-mono text-[11px] tracking-[0.2em] ${
                  state === "done" ? "text-zinc-500 line-through" : state === "active" ? "text-amber-200" : "text-zinc-600"
                }`}
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-8 h-px w-full overflow-hidden bg-white/10">
        <div className="h-full w-1/3 animate-indeterminate bg-gradient-to-r from-transparent via-amber-300 to-transparent" />
      </div>
    </div>
  );
}

export function ErrorPanel({ error, onReset }: { error: UploadError; onReset: () => void }) {
  return (
    <div className="mx-auto w-full max-w-2xl border border-red-500/30 bg-red-950/20">
      <div className="flex items-start gap-4 border-b border-red-500/20 px-6 py-5">
        <FileWarning className="mt-0.5 h-6 w-6 shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="border border-red-400/40 bg-red-500/10 px-2 py-0.5 font-mono text-[10px] tracking-[0.2em] text-red-300">
              {error.code}
            </span>
          </div>
          <p className="mt-2 text-[15px] leading-snug text-red-200">{error.message}</p>
        </div>
      </div>

      {error.details.length > 0 && (
        <div className="border-b border-red-500/10 px-6 py-4">
          <p className="mb-2 font-mono text-[10px] tracking-[0.22em] text-red-300/70">TECHNICAL DETAILS</p>
          <ul className="space-y-1.5">
            {error.details.map((d, i) => (
              <li key={i} className="break-words font-mono text-[11px] leading-relaxed text-red-200/60">
                › {d}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error.logs.length > 0 && (
        <div className="px-6 py-4">
          <details className="group">
            <summary className="cursor-pointer font-mono text-[10px] tracking-[0.22em] text-zinc-500 transition-colors hover:text-zinc-300">
              ENGINE DIAGNOSTICS ({error.logs.length} LINES) <span className="inline-block group-open:rotate-90">▸</span>
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto border border-white/10 bg-black/50 p-3 font-mono text-[10px] leading-relaxed text-zinc-400">
              {error.logs.join("\n")}
            </pre>
          </details>
        </div>
      )}

      <div className="px-6 pb-5">
        <button
          onClick={onReset}
          className="flex items-center gap-2 border border-white/15 bg-white/[0.04] px-4 py-2 font-mono text-[11px] tracking-[0.2em] text-zinc-200 transition-colors hover:border-amber-300/50 hover:text-amber-200"
        >
          <RotateCcw className="h-3.5 w-3.5" /> ANALYZE ANOTHER DEMO
        </button>
      </div>
    </div>
  );
}
