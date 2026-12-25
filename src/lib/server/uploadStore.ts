import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Server-side staging area for chunked .dem uploads.
 * Chunks are stored as numbered files under a per-upload directory and
 * reassembled into a single buffer right before parsing.
 */

export const UPLOAD_DIR = process.env.DEADHEAT_UPLOAD_DIR ?? path.resolve(".deadheat/uploads");

export const MAX_CHUNK_BYTES = 16 * 1024 * 1024;

const UPLOAD_ID_PATTERN = /^[0-9a-f]{8}-?[0-9a-f-]{20,64}$/i;

export function assertUploadId(uploadId: string) {
  if (!UPLOAD_ID_PATTERN.test(uploadId)) {
    throw new Error(`Invalid uploadId "${uploadId}".`);
  }
}

export function chunkPath(uploadId: string, index: number) {
  assertUploadId(uploadId);
  return path.join(UPLOAD_DIR, uploadId, String(index).padStart(6, "0"));
}

export async function saveChunk(uploadId: string, index: number, data: Buffer) {
  if (data.length === 0) {
    throw new Error("Empty chunk.");
  }
  if (data.length > MAX_CHUNK_BYTES) {
    throw new Error(`Chunk too large: ${data.length} bytes (max ${MAX_CHUNK_BYTES}).`);
  }

  const target = chunkPath(uploadId, index);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, data);
}

/** Reads chunks 0..chunkCount-1, verifies sizes, returns one buffer. */
export async function readChunkedUpload(uploadId: string, chunkCount: number, expectedBytes: number): Promise<Buffer> {
  assertUploadId(uploadId);

  const result=Buffer.allocUnsafe(expectedBytes);
  let total = 0;

  for (let i = 0; i < chunkCount; i++) {
    const target = chunkPath(uploadId, i);
    let part: Buffer;
    try {
      part = await fs.readFile(target);
    } catch {
      throw new Error(`Missing chunk ${i} of ${chunkCount}.`);
    }
    if(total+part.length>expectedBytes)throw Error("Invalid chunk size");
    part.copy(result,total);
    total += part.length;
  }

  if (total !== expectedBytes) {
    throw new Error(`Reassembled size mismatch: expected ${expectedBytes} bytes, got ${total}.`);
  }

  return result;
}
