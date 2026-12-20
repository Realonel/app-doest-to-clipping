import { NextRequest, NextResponse } from "next/server";
import { enqueueJob, readJob, updateJob } from "@/lib/jobs";
import { runJob } from "@/lib/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await ctx.params;
  const job = await readJob(id);
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (job.stage !== "failed" && job.stage !== "done") {
    return NextResponse.json({ id, alreadyRunning: true }, { status: 202 });
  }
  await updateJob(id, {
    stage: "queued",
    progress: 0,
    message: "Back in the queue…",
    error: undefined,
    clips: [],
    clipCount: 0,
    totalClipSeconds: 0,
    processingMs: undefined,
  });
  enqueueJob(id, () => runJob(id));
  return NextResponse.json({ id }, { status: 202 });
}
