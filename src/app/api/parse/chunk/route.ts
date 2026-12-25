import {current,safe,limited} from "@/lib/server/store";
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
  const me=await current()
  if(!me||!safe(request))return jsonError({code:"AUTH",message:"Войдите снова",details:[],logs:[]},403)
  if(Number(request.headers.get("content-length"))>10*1024*1024)return new Response(null,{status:413})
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

    const raw=String(form.get("uploadId")??"")
    if(!/^[a-f0-9-]{36}$/i.test(raw)||limited("chunk:"+me.id,400))return new Response(null,{status:400})
    const uploadId=me.id.toString(16).padStart(8,"0")+"-"+raw;
    const index = Number(form.get("index") ?? NaN);
    const total = Number(form.get("total") ?? NaN);
    const totalBytes = Number(form.get("totalBytes") ?? NaN);
    const chunk = form.get("chunk");

    if (!Number.isInteger(index) || index < 0 || index >= total || !Number.isInteger(total) || total < 1 || total > 171 || !Number.isSafeInteger(totalBytes) || total!==Math.ceil(totalBytes/6291456)) {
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

    if (!(chunk instanceof File) || chunk.size!==Math.min(6291456,totalBytes-index*6291456)) {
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
