import { NextRequest, NextResponse } from "next/server";
import { queuePosition, readJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const { id } = await ctx.params;
  const job = await readJob(id);
  if (!job) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", title: "That job doesn't exist", message: "It may have been removed, or the link is mistyped." } },
      { status: 404 },
    );
  }
  const position = job.stage === "queued" ? queuePosition(id) : 0;
  return NextResponse.json({ ...job, queuePosition: position }, { headers: { "Cache-Control": "no-store" } });
}
