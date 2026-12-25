import { promises as fs } from "node:fs";
import { ZipArchive, type ArchiverError } from "archiver";
import { NextRequest, NextResponse } from "next/server";
import { downloadName } from "@/lib/format";
import { jobFile, readJob } from "@/lib/jobs";
import { jobOptions } from "@/lib/options";
import type { Variant } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const job = await readJob(id);
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (job.stage !== "done" || job.clips.length === 0) {
    return NextResponse.json({ error: "Clips aren't ready yet" }, { status: 409 });
  }
  const requested = new URL(req.url).searchParams.get("variant");
  const variant: Variant = requested === "wide" || requested === "vertical" ? requested : jobOptions(job).format;

  const archive = new ZipArchive({ zlib: { level: 6 } });
  let added = 0;
  for (const clip of job.clips) {
    const asset = clip[variant];
    if (!asset) continue;
    const file = jobFile(id, asset.file);
    try {
      await fs.access(file);
      archive.file(file, { name: downloadName(clip.rank, clip.hook, variant) });
      added += 1;
    } catch {
      // Skip a missing file rather than failing the whole archive.
    }
  }
  if (added === 0) {
    return NextResponse.json({ error: "That format wasn't rendered for this job" }, { status: 404 });
  }

  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      archive.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
      archive.on("warning", (err: ArchiverError) => {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") controller.error(err);
      });
      archive.on("error", (err) => controller.error(err));
      archive.on("end", () => controller.close());
    },
    cancel() {
      archive.abort();
    },
  });
  void archive.finalize().catch((err) => {
    try {
      controllerRef?.error(err);
    } catch {
      // Stream already closed or errored.
    }
  });

  const filename = `snipwave-${job.clips.length}-clips-${variant}.zip`;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
