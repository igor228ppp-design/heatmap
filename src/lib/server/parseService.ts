import { NextResponse } from "next/server";

/**
 * Shared server-side glue between the HTTP layer and @deademx/engine.
 * Every byte goes through the engine — this module only translates results
 * and structured errors into HTTP responses.
 */

export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
export const LOG_TAIL_LIMIT = 220;

export function jsonError(
  error: { code: string; message: string; details: string[]; logs: string[] },
  status: number,
) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function parseDemoBuffer(
  buffer: Buffer,
  fileName: string,
  prefixLogs: string[],
) {
  const { parseDeadlockMovement, DemoParseError, DemoErrorCode } =
    await import("@deademx/engine");

  const logs: string[] = [
    ...prefixLogs,
    `[api] received "${fileName}" (${buffer.length} bytes)`,
  ];

  if (buffer.length === 0) {
    return jsonError(
      {
        code: DemoErrorCode.EMPTY_FILE,
        message: "The uploaded file is empty.",
        details: ["Received a 0-byte file."],
        logs,
      },
      422,
    );
  }

  if (buffer.length > MAX_FILE_BYTES) {
    return jsonError(
      {
        code: DemoErrorCode.FILE_TOO_LARGE,
        message: `File too large (${(buffer.length / 1024 / 1024).toFixed(0)} MiB). Maximum is 1024 MiB.`,
        details: [
          `Size cap: ${MAX_FILE_BYTES} bytes; received: ${buffer.length} bytes.`,
        ],
        logs,
      },
      422,
    );
  }

  try {
    if (buffer.subarray(0, 7).toString("ascii") !== "PBDEMS2") {
      return jsonError(
        {
          code: "INVALID_HEADER",
          message: "Файл не является демозаписью Source 2.",
          details: [],
          logs,
        },
        422,
      );
    }
    const { movement } = await import("./movement.mjs");
    const result = await movement(buffer).catch(async () => {
      logs.push("Повторный разбор совместимым движком для старых записей");
      return parseDeadlockMovement(buffer, { maxFileBytes: MAX_FILE_BYTES });
    });

    return NextResponse.json({
      ok: true,
      meta: result.meta,
      players: result.players,
      records: result.records,
      warnings: result.warnings,
      logs: [...logs, ...result.logs].slice(-LOG_TAIL_LIMIT),
    });
  } catch (error) {
    if (error instanceof DemoParseError) {
      return jsonError(
        {
          code: error.code,
          message: error.message,
          details: error.details,
          logs: [...logs, ...error.logs].slice(-LOG_TAIL_LIMIT),
        },
        422,
      );
    }

    throw error;
  }
}
