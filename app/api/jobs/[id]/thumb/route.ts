import { NextRequest } from "next/server";
import { serveFile } from "@/lib/http";
import { jobFile, readJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const job = await readJob(id);
  if (!job?.thumb) return new Response("Not found", { status: 404 });
  return serveFile(jobFile(id, job.thumb), { contentType: "image/jpeg" });
}
