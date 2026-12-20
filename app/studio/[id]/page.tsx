import type { Metadata } from "next";
import { StudioView } from "@/components/StudioView";
import { readJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Cutting table — Snipwave",
  description: "Watch Snipwave find the strongest moments and render captioned clips.",
};

export default async function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await readJob(id).catch(() => null);
  return <StudioView id={id} initialJob={job} />;
}
