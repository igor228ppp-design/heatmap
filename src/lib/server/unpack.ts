import { zstdDecompress } from "node:zlib";
import { promisify } from "node:util";
import { MAX_FILE_BYTES } from "./parseService";
import { ReplayError } from "./deadlock";
import bz from "seek-bzip";
const decompress = promisify(zstdDecompress);
type Progress = (message: string) => void;
const tooLarge = () =>
  new ReplayError("Запись превышает лимит в 1 ГиБ.", "invalid");

export async function download(
  url: URL,
  signal: AbortSignal,
  progress: Progress,
) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(150000)]),
  });
  if ([403, 404, 410].includes(response.status))
    throw new ReplayError("Запись уже недоступна на сервере Valve.", "missing");
  if (!response.ok || !response.body)
    throw new ReplayError(
      "Сервер Valve не отдал запись. Повтори попытку позже.",
    );
  const total = Number(response.headers.get("content-length")) || 0;
  if (total > MAX_FILE_BYTES) {
    await response.body.cancel();
    throw tooLarge();
  }
  const chunks: Buffer[] = [];
  const reader = response.body.getReader();
  let size = 0,
    previous = -1;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    const mb = Math.floor(size / 1048576);
    if (mb !== previous) {
      previous = mb;
      progress(
        "Скачиваем запись с сервера Valve · " +
          mb +
          (total ? " из " + Math.ceil(total / 1048576) : "") +
          " МиБ",
      );
    }
  }
  if (!size || (total && total !== size))
    throw new ReplayError("Загрузка прервалась. Попробуй снова.");
  const raw = Buffer.concat(chunks, size);
  chunks.length = 0;
  progress("Распаковываем запись…");
  let buffer: Buffer;
  if (raw.subarray(0, 4).toString("hex") === "28b52ffd") {
    buffer = await decompress(raw, { maxOutputLength: MAX_FILE_BYTES });
  } else if (raw.subarray(0, 3).toString() === "BZh") {
    const blocks: Buffer[] = [];
    const block = 1024 * 1024;
    let length = 0;
    bz.decode(raw, {
      writeByte(byte: number) {
        if (length >= MAX_FILE_BYTES) throw tooLarge();
        if (length % block === 0) blocks.push(Buffer.allocUnsafe(block));
        blocks[blocks.length - 1][length++ % block] = byte;
      },
    });
    buffer = Buffer.concat(blocks, length);
  } else buffer = raw;
  if (buffer.subarray(0, 7).toString() !== "PBDEMS2")
    throw new ReplayError(
      "Вместо демозаписи получен файл другого формата.",
      "invalid",
    );
  return buffer;
}
