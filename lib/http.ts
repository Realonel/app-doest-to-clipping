import { createReadStream, promises as fs } from "node:fs";
import { Readable } from "node:stream";

export interface ServeOptions {
  contentType: string;
  downloadName?: string;
  cacheControl?: string;
  range?: string | null;
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"`;
}

export async function serveFile(absPath: string, opts: ServeOptions): Promise<Response> {
  let stat;
  try {
    stat = await fs.stat(absPath);
  } catch {
    return new Response("Not found", { status: 404 });
  }
  if (!stat.isFile()) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "Content-Type": opts.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": opts.cacheControl ?? "private, max-age=3600",
  });
  if (opts.downloadName) headers.set("Content-Disposition", contentDisposition(opts.downloadName));

  const size = stat.size;
  const range = !opts.downloadName ? opts.range : null;

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (m[1] === "" && m[2] === "")) {
      return new Response("Range not satisfiable", { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    let start: number;
    let end: number;
    if (m[1] === "") {
      const suffix = Number(m[2]);
      start = Math.max(0, size - suffix);
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === "" ? size - 1 : Math.min(size - 1, Number(m[2]));
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return new Response("Range not satisfiable", { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    const stream = createReadStream(absPath, { start, end });
    return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: 206, headers });
  }

  headers.set("Content-Length", String(size));
  const stream = createReadStream(absPath);
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status: 200, headers });
}
