import { jsonError, MAX_FILE_BYTES } from "@/lib/server/parseService";
import { saveChunk } from "@/lib/server/uploadStore";

/**
 * POST /api/parse/chunk — stores one slice of a chunked .dem upload.
 * Nothing is parsed here; /api/parse finalizes and hands bytes to the engine.
 */

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonError(
        { code: "BAD_REQUEST", message: "Malformed chunk upload.", details: ["multipart/form-data expected."], logs: [] },
        400
      );
    }

    const uploadId = String(form.get("uploadId") ?? "");
    const index = Number(form.get("index") ?? NaN);
    const total = Number(form.get("total") ?? NaN);
    const totalBytes = Number(form.get("totalBytes") ?? NaN);
    const chunk = form.get("chunk");

    if (!Number.isInteger(index) || index < 0 || index > 100_000 || !Number.isInteger(total) || total < 1 || total > 100_000) {
      return jsonError(
        { code: "BAD_REQUEST", message: "Bad chunk indexes.", details: [`index=${form.get("index")} total=${form.get("total")}`], logs: [] },
        400
      );
    }

    if (Number.isFinite(totalBytes) && totalBytes > MAX_FILE_BYTES) {
      return jsonError(
        { code: "FILE_TOO_LARGE", message: "Declared upload exceeds the 1 GB cap.", details: [`totalBytes=${totalBytes}`], logs: [] },
        422
      );
    }

    if (!(chunk instanceof File)) {
      return jsonError(
        { code: "BAD_REQUEST", message: "Chunk payload missing.", details: [], logs: [] },
        400
      );
    }

    try {
      await saveChunk(uploadId, index, Buffer.from(await chunk.arrayBuffer()));
    } catch (error) {
      return jsonError(
        {
          code: "CHUNK_REJECTED",
          message: "Could not store the chunk.",
          details: [error instanceof Error ? error.message : String(error)],
          logs: [],
        },
        422
      );
    }

    return Response.json({ ok: true, uploaded: index });
  } catch (unexpected) {
    console.error("[api/parse/chunk] unexpected failure", unexpected);
    return jsonError(
      {
        code: "CHUNK_FAILURE",
        message: "Unexpected server failure while storing the chunk.",
        details: [unexpected instanceof Error ? `${unexpected.name}: ${unexpected.message}` : String(unexpected)],
        logs: [],
      },
      500
    );
  }
}
