import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { AppError } from "./errors";

const MAX_HEADER_BYTES = 16 * 1024;
const MAX_FIELD_BYTES = 8 * 1024;

export interface ParsedUpload {
  fields: Record<string, string>;
  file: { filename: string; tempPath: string; bytes: number } | null;
}

function malformed(): AppError {
  return new AppError(
    "INVALID_UPLOAD",
    "The upload didn't arrive intact",
    "The file transfer was interrupted. Try picking the file again.",
    { canUpload: true },
  );
}

function boundaryOf(contentType: string): string {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
  const boundary = (match?.[1] || match?.[2] || "").trim();
  if (!boundary || boundary.length > 200) throw malformed();
  return boundary;
}

function dispositionValue(header: string, key: string): string | null {
  const match = new RegExp(`(?:^|;)\\s*${key}="([^"]*)"`, "i").exec(header);
  if (match) return match[1];
  const bare = new RegExp(`(?:^|;)\\s*${key}=([^;\\s]+)`, "i").exec(header);
  return bare ? bare[1] : null;
}

/**
 * Parses a multipart/form-data request body as a stream, writing the file part
 * straight to a temp file on disk so large uploads don't sit in memory.
 */
export async function streamMultipartUpload(
  body: ReadableStream<Uint8Array> | null,
  contentType: string,
  tempDir: string,
  limits: { maxFileBytes: number; maxBodyBytes: number },
): Promise<ParsedUpload> {
  if (!body) throw malformed();
  const boundary = boundaryOf(contentType);
  const initialDelimiter = Buffer.from(`--${boundary}`);
  const partDelimiter = Buffer.from(`\r\n--${boundary}`);

  const fields: Record<string, string> = {};
  let file: ParsedUpload["file"] = null;
  let handle: FileHandle | null = null;
  let buf: Buffer = Buffer.alloc(0);
  let state: "preamble" | "headers" | "data" | "after" | "done" = "preamble";
  let total = 0;

  let current: { name: string; isFile: boolean } | null = null;
  let fieldChunks: Buffer[] = [];
  let fieldBytes = 0;
  let fileBytes = 0;

  async function emit(chunk: Buffer): Promise<void> {
    if (chunk.length === 0) return;
    if (!current) throw malformed();
    if (current.isFile) {
      fileBytes += chunk.length;
      if (fileBytes > limits.maxFileBytes) {
        throw new AppError(
          "FILE_TOO_LARGE",
          `That file is larger than ${Math.round(limits.maxFileBytes / (1024 * 1024))} MB`,
          "Compress the video or trim it down, then try again.",
          { canUpload: true },
        );
      }
      if (!handle) throw malformed();
      let offset = 0;
      while (offset < chunk.length) {
        const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset);
        if (bytesWritten <= 0) throw malformed();
        offset += bytesWritten;
      }
    } else {
      fieldBytes += chunk.length;
      if (fieldBytes > MAX_FIELD_BYTES) throw malformed();
      fieldChunks.push(Buffer.from(chunk));
    }
  }

  async function openFilePart(filename: string): Promise<void> {
    if (file || handle) {
      throw new AppError(
        "INVALID_UPLOAD",
        "Only one video file can be uploaded at a time",
        "Pick a single video file and try again.",
        { canUpload: true },
      );
    }
    await fs.mkdir(tempDir, { recursive: true });
    const tempPath = path.join(tempDir, `upload-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}.part`);
    handle = await fs.open(tempPath, "wx");
    file = { filename, tempPath, bytes: 0 };
  }

  async function finishField(): Promise<void> {
    if (!current || current.isFile) return;
    if (Object.keys(fields).length >= 32) throw malformed();
    fields[current.name] = Buffer.concat(fieldChunks).toString("utf8");
    fieldChunks = [];
    fieldBytes = 0;
  }

  async function process(): Promise<void> {
    for (;;) {
      if (state === "done") return;
      if (state === "preamble") {
        const idx = buf.indexOf(initialDelimiter);
        if (idx === -1) {
          if (buf.length > initialDelimiter.length) {
            buf = buf.subarray(buf.length - (initialDelimiter.length - 1));
          }
          return;
        }
        buf = buf.subarray(idx + initialDelimiter.length);
        state = "after";
        continue;
      }
      if (state === "headers") {
        const sep = buf.indexOf("\r\n\r\n");
        if (sep === -1) {
          if (buf.length > MAX_HEADER_BYTES) throw malformed();
          return;
        }
        const block = buf.subarray(0, sep).toString("utf8");
        buf = buf.subarray(sep + 4);
        let disposition = "";
        for (const line of block.split("\r\n")) {
          const colon = line.indexOf(":");
          if (colon <= 0) continue;
          if (line.slice(0, colon).trim().toLowerCase() === "content-disposition") {
            disposition = line.slice(colon + 1).trim();
          }
        }
        const name = dispositionValue(disposition, "name");
        if (!name) throw malformed();
        const filename = dispositionValue(disposition, "filename");
        if (filename !== null) {
          await openFilePart(filename);
          current = { name, isFile: true };
        } else {
          current = { name, isFile: false };
          fieldChunks = [];
          fieldBytes = 0;
        }
        state = "data";
        continue;
      }
      if (state === "data") {
        const idx = buf.indexOf(partDelimiter);
        if (idx === -1) {
          const keep = partDelimiter.length - 1;
          if (buf.length > keep) {
            const safe = buf.length - keep;
            const chunk = buf.subarray(0, safe);
            buf = buf.subarray(safe);
            await emit(chunk);
          }
          return;
        }
        if (idx > 0) await emit(buf.subarray(0, idx));
        buf = buf.subarray(idx + partDelimiter.length);
        state = "after";
        continue;
      }
      if (state === "after") {
        if (buf.length < 2) return;
        if (buf[0] === 0x2d && buf[1] === 0x2d) {
          await finishField();
          current = null;
          state = "done";
          continue;
        }
        if (buf[0] === 0x0d && buf[1] === 0x0a) {
          await finishField();
          buf = buf.subarray(2);
          current = null;
          state = "headers";
          continue;
        }
        throw malformed();
      }
    }
  }

  let succeeded = false;
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limits.maxBodyBytes) {
        await reader.cancel().catch(() => {});
        throw new AppError(
          "FILE_TOO_LARGE",
          "That upload is larger than allowed",
          "Compress the video or trim it down, then try again.",
          { canUpload: true },
        );
      }
      buf = buf.length === 0 ? Buffer.from(value) : Buffer.concat([buf, Buffer.from(value)]);
      await process();
    }
    if ((state as string) !== "done") throw malformed();
    const openHandle = handle as FileHandle | null;
    if (openHandle) {
      await openHandle.close();
      handle = null;
    }
    const finished = file as ParsedUpload["file"];
    if (finished) {
      finished.bytes = fileBytes;
      if (finished.bytes === 0) {
        await fs.unlink(finished.tempPath).catch(() => {});
      }
    }
    succeeded = true;
    return { fields, file: finished };
  } catch (err) {
    const partialHandle = handle as FileHandle | null;
    if (partialHandle) await partialHandle.close().catch(() => {});
    const partial = file as ParsedUpload["file"];
    if (partial) await fs.unlink(partial.tempPath).catch(() => {});
    if (err instanceof AppError) throw err;
    throw malformed();
  } finally {
    const leftover = handle as FileHandle | null;
    if (!succeeded && leftover) await leftover.close().catch(() => {});
  }
}
