import {current,safe,analyze,limited} from "@/lib/server/store";
import { promises as fs } from "node:fs";
import path from "node:path";

import { jsonError, MAX_FILE_BYTES } from "@/lib/server/parseService";
import { UPLOAD_DIR, readChunkedUpload } from "@/lib/server/uploadStore";

/**
 * POST /api/parse
 *
 * Two modes, both ending inside @deademx/engine:
 *  - multipart `file` — classic single-request upload of a .dem replay
 *  - multipart `uploadId` + `name` + `size` + `chunks` — finalize a chunked
 *    upload that was previously streamed piecemeal to /api/parse/chunk
 *    (used by the UI so long uploads survive gateway limits)
 */

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const me=await current()
  if(!me||!safe(request))return jsonError({code:"AUTH",message:"Войдите снова",details:[],logs:[]},403)
  if(Number(request.headers.get("content-length"))>10*1024*1024)return new Response(null,{status:413})
  try {
    const { DemoErrorCode } = await import("@deademx/engine");

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonError(
        {
          code: "BAD_REQUEST",
          message: "Expected a multipart form upload with a .dem file.",
          details: ["Send the replay as multipart/form-data in the `file` field, or finalize a chunked upload."],
          logs: [],
        },
        400
      );
    }

    // ---- finalize chunked upload ----
    if(limited("demo:"+me.id,4))return jsonError({code:"LIMIT",message:"Повторите через минуту",details:[],logs:[]},429)
    const raw=form.get("uploadId")
    if(raw!==null&&!/^[a-f0-9-]{36}$/i.test(String(raw)))return new Response(null,{status:400})
    const uploadId=raw?me.id.toString(16).padStart(8,"0")+"-"+raw:null;
    if (typeof uploadId === "string" && uploadId.length > 0) {
      const name = String(form.get("name") ?? "replay.dem");
      const size = Number(form.get("size") ?? NaN);
      const chunks = Number(form.get("chunks") ?? NaN);

      if (!Number.isFinite(size) || !Number.isFinite(chunks) || chunks !== Math.ceil(size/6291456) || chunks < 1 || size < 0) {
        return jsonError(
          {
            code: "BAD_REQUEST",
            message: "Malformed chunked-upload finalize request.",
            details: [`uploadId="${uploadId}" size=${form.get("size")} chunks=${form.get("chunks")}`],
            logs: [],
          },
          400
        );
      }

      if (!name.toLowerCase().endsWith(".dem")) {
        await cleanup(uploadId);
        return jsonError(
          {
            code: DemoErrorCode.WRONG_EXTENSION,
            message: "Wrong file type — please upload a .dem replay file.",
            details: [`Received: "${name}".`],
            logs: [`[api] chunked upload ${uploadId}`],
          },
          422
        );
      }

      if (size > MAX_FILE_BYTES) {
        await cleanup(uploadId);
        return jsonError(
          {
            code: DemoErrorCode.FILE_TOO_LARGE,
            message: `File too large (${(size / 1024 / 1024).toFixed(0)} MiB). Maximum is 1024 MiB.`,
            details: [],
            logs: [`[api] chunked upload ${uploadId}: ${size} bytes in ${chunks} chunk(s)`],
          },
          422
        );
      }

      let buffer: Buffer;
      try {
        buffer = await readChunkedUpload(uploadId, chunks, size);
      } catch (error) {
        await cleanup(uploadId);
        return jsonError(
          {
            code: "UPLOAD_INCOMPLETE",
            message: "The chunked upload is incomplete or corrupted — please try again.",
            details: [error instanceof Error ? error.message : String(error)],
            logs: [`[api] failed to reassemble upload ${uploadId}`],
          },
          422
        );
      }

      await cleanup(uploadId);

      return await analyze(me.id,buffer,name);
    }

    // ---- direct single-request upload ----
    const file = form.get("file");

    if (!(file instanceof File)) {
      return jsonError(
        {
          code: "BAD_REQUEST",
          message: "No demo file was uploaded.",
          details: ["Multipart field `file` is missing or empty."],
          logs: [],
        },
        400
      );
    }

    if (!file.name.toLowerCase().endsWith(".dem")) {
      return jsonError(
        {
          code: DemoErrorCode.WRONG_EXTENSION,
          message: "Wrong file type — please upload a .dem replay file.",
          details: [
            `Received: "${file.name}".`,
            "Only Valve Source 2 replay files with the .dem extension are accepted (Steam → Deadlock → Watch → Download replay).",
          ],
          logs: [`[api] received "${file.name}" (${file.size} bytes)`],
        },
        422
      );
    }

    return await analyze(me.id,Buffer.from(await file.arrayBuffer()),file.name);
  } catch (unexpected) {
    console.error("[api/parse] unexpected failure", unexpected);

    return jsonError(
      {
        code: "ENGINE_FAILURE",
        message: "Unexpected server failure while parsing the demo.",
        details: [unexpected instanceof Error ? `${unexpected.name}: ${unexpected.message}` : String(unexpected)],
        logs: [],
      },
      500
    );
  }
}

async function cleanup(uploadId: string) {
  try {
    if(!/^[a-f0-9]{8}-[a-f0-9-]{36}$/i.test(uploadId))return;
    await fs.rm(path.join(UPLOAD_DIR, uploadId), { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}
