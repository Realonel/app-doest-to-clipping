import { NextRequest, NextResponse } from "next/server";
import { downloadName } from "@/lib/format";
import { serveFile } from "@/lib/http";
import { jobFile, readJob } from "@/lib/jobs";
import { jobOptions } from "@/lib/options";
import type { Variant } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; clipId: string; action: string }> },
): Promise<Response> {
  const { id, clipId, action } = await ctx.params;
  if (!/^\d{2}$/.test(clipId) || !["video", "download", "poster"].includes(action)) {
    return new Response("Not found", { status: 404 });
  }
  const job = await readJob(id);
  if (!job) return new Response("Not found", { status: 404 });
  const clip = job.clips.find((c) => c.id === clipId);
  if (!clip) return new Response("Not found", { status: 404 });

  const url = new URL(req.url);
  const requested = url.searchParams.get("variant");
  const variant: Variant = requested === "wide" || requested === "vertical" ? requested : jobOptions(job).format;
  const asset = clip[variant];
  if (!asset) return new Response("That format wasn't rendered for this job", { status: 404 });

  if (action === "poster") {
    return serveFile(jobFile(id, asset.poster), { contentType: "image/jpeg" });
  }
  return serveFile(jobFile(id, asset.file), {
    contentType: "video/mp4",
    range: action === "video" ? req.headers.get("range") : null,
    downloadName: action === "download" ? downloadName(clip.rank, clip.hook, variant) : undefined,
    cacheControl: action === "download" ? "no-store" : "private, max-age=3600",
  });
}

export async function HEAD(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string; clipId: string; action: string }> },
): Promise<Response> {
  return GET(_req, ctx);
}
