import type { ParseErrorResponse, ParseSuccessResponse } from "@/lib/types";
import { dhHeaders } from "@/lib/sessionToken";

/**
 * Client upload helper. Small files go in one request; large replays are
 * streamed in fixed-size chunks so no single request trips gateway limits.
 * Every response is read as text first and parsed defensively — a gateway
 * HTML/text error is surfaced as a readable UploadHttpError instead of a
 * JSON.parse crash.
 */

export type ParseResponseBody = ParseSuccessResponse | ParseErrorResponse;

const CHUNK_BYTES = 6 * 1024 * 1024;
const DIRECT_LIMIT_BYTES = 8 * 1024 * 1024;
const CHUNK_ATTEMPTS = 3;

export interface UploadProgress {
  phase: "uploading" | "finalizing";
  uploadedBytes: number;
  totalBytes: number;
  chunkIndex: number;
  chunkCount: number;
}

export class UploadHttpError extends Error {
  status: number;
  bodySnippet: string;

  constructor(status: number, bodySnippet: string) {
    super(`Server returned HTTP ${status}${bodySnippet ? `: ${bodySnippet}` : ""}`);
    this.name = "UploadHttpError";
    this.status = status;
    this.bodySnippet = bodySnippet;
  }
}

/** Reads response text first, then parses JSON — never throws on markup. */
async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();

  try {
    return JSON.parse(text);
  } catch {
    const snippet = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
    throw new UploadHttpError(response.status, snippet || "(empty response body)");
  }
}

export async function uploadDemo(
  file: File,
  onProgress: (progress: UploadProgress) => void
): Promise<ParseResponseBody> {
  if (file.size <= DIRECT_LIMIT_BYTES) {
    const form = new FormData();
    form.append("file", file);

    onProgress({ phase: "uploading", uploadedBytes: file.size, totalBytes: file.size, chunkIndex: 1, chunkCount: 1 });

    const response = await fetch("/api/parse", {
      method: "POST",
      body: form,
      headers: { ...dhHeaders() },
    });
    return (await readJsonResponse(response)) as ParseResponseBody;
  }

  const uploadId = crypto.randomUUID();
  const chunkCount = Math.ceil(file.size / CHUNK_BYTES);

  for (let index = 0; index < chunkCount; index++) {
    const start = index * CHUNK_BYTES;
    const blob = file.slice(start, Math.min(start + CHUNK_BYTES, file.size));

    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt += 1;
      try {
        const form = new FormData();
        form.append("uploadId", uploadId);
        form.append("index", String(index));
        form.append("total", String(chunkCount));
        form.append("totalBytes", String(file.size));
        form.append("chunk", blob, `chunk-${index}`);

        const response = await fetch("/api/parse/chunk", {
          method: "POST",
          body: form,
          headers: { ...dhHeaders() },
        });
        const json = (await readJsonResponse(response)) as { ok?: boolean; error?: { message?: string } };

        if (!json.ok) {
          throw new UploadHttpError(response.status, json.error?.message ?? "chunk rejected");
        }

        break;
      } catch (error) {
        if (attempt >= CHUNK_ATTEMPTS) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }

    onProgress({
      phase: "uploading",
      uploadedBytes: Math.min(start + CHUNK_BYTES, file.size),
      totalBytes: file.size,
      chunkIndex: index + 1,
      chunkCount,
    });
  }

  onProgress({
    phase: "finalizing",
    uploadedBytes: file.size,
    totalBytes: file.size,
    chunkIndex: chunkCount,
    chunkCount,
  });

  const finalize = new FormData();
  finalize.append("uploadId", uploadId);
  finalize.append("name", file.name);
  finalize.append("size", String(file.size));
  finalize.append("chunks", String(chunkCount));

  const response = await fetch("/api/parse", {
    method: "POST",
    body: finalize,
    headers: { ...dhHeaders() },
  });
  return (await readJsonResponse(response)) as ParseResponseBody;
}
