import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { AppError, toJobError } from "@/lib/errors";
import { createJob, enqueueJob, jobFile } from "@/lib/jobs";
import { parseJobOptions } from "@/lib/options";
import { runJob } from "@/lib/pipeline";
import { parseYouTubeUrl } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_MB = Math.max(10, Number(process.env.MAX_UPLOAD_MB || 500));
const ALLOWED_EXT = new Set(["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpeg", "mpg", "ts"]);

function fail(err: unknown, status = 400): NextResponse {
  const e = toJobError(err);
  return NextResponse.json({ error: e }, { status });
}

function optionsFrom(input: { captionLanguage?: unknown; clipCount?: unknown; format?: unknown; textOverlay?: unknown }) {
  const options = parseJobOptions(input);
  if (!options) {
    throw new AppError(
      "INVALID_OPTIONS",
      "Those clip settings aren't supported",
      "Choose English, Hindi or Hinglish captions, 1 to 15 clips, vertical 9:16 or widescreen 16:9, and title + captions, captions only, title only or no text.",
    );
  }
  return options;
}

function cleanTitle(filename: string): string {
  const base = path.basename(filename).replace(/\.[a-z0-9]+$/i, "");
  const cleaned = base.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Uploaded video").slice(0, 120);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const contentType = req.headers.get("content-type") || "";

  try {
    if (contentType.includes("multipart/form-data")) {
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        throw new AppError("INVALID_UPLOAD", "The upload didn't arrive intact", "The file transfer was interrupted. Try picking the file again.", {
          canUpload: true,
        });
      }
      const file = form.get("file");
      if (!(file instanceof File)) {
        throw new AppError("NO_FILE", "No video file was attached", "Pick a video file to upload, then try again.", { canUpload: true });
      }
      if (file.size === 0) {
        throw new AppError("EMPTY_FILE", "That file is empty", "Pick a video file with picture and sound, then try again.", { canUpload: true });
      }
      const maxBytes = MAX_UPLOAD_MB * 1024 * 1024;
      if (file.size > maxBytes) {
        throw new AppError(
          "FILE_TOO_LARGE",
          `That file is larger than ${MAX_UPLOAD_MB} MB`,
          `Snipwave accepts uploads up to ${MAX_UPLOAD_MB} MB. Compress the video or trim it down, then try again.`,
          { canUpload: true },
        );
      }
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      if (!ALLOWED_EXT.has(ext)) {
        throw new AppError(
          "UNSUPPORTED_FILE",
          "That file type isn't supported",
          "Upload an MP4, MOV, WebM, MKV, M4V, AVI or MPEG video file.",
          { canUpload: true },
        );
      }
      const options = optionsFrom({
        captionLanguage: form.get("captionLanguage"),
        clipCount: form.get("clipCount"),
        format: form.get("format"),
        textOverlay: form.get("textOverlay"),
      });
      const job = await createJob({
        sourceType: "upload",
        title: cleanTitle(file.name),
        message: "Uploading your video…",
        options,
      });
      const buf = Buffer.from(await file.arrayBuffer());
      await fs.writeFile(jobFile(job.id, `source-upload.${ext}`), buf);
      await fs.appendFile(
        jobFile(job.id, "ingest.log"),
        `${new Date().toISOString()} upload ${buf.length} bytes ${ext}\n`,
      );
      enqueueJob(job.id, () => runJob(job.id));
      return NextResponse.json({ id: job.id }, { status: 202 });
    }

    let body: {
      url?: unknown;
      demo?: unknown;
      captionLanguage?: unknown;
      clipCount?: unknown;
      format?: unknown;
      textOverlay?: unknown;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return fail(new AppError("INVALID_REQUEST", "Nothing to clip yet", "Send a YouTube link or choose a video file."));
    }
    const options = optionsFrom({
      captionLanguage: body.captionLanguage,
      clipCount: body.clipCount,
      format: body.format,
      textOverlay: body.textOverlay,
    });

    if (body.demo === true) {
      const job = await createJob({
        sourceType: "demo",
        title: "The Five-Minute Creator Playbook",
        author: "Snipwave demo",
        message: "Setting up the demo video…",
        options,
      });
      enqueueJob(job.id, () => runJob(job.id));
      return NextResponse.json({ id: job.id }, { status: 202 });
    }

    if (typeof body.url !== "string" || !body.url.trim()) {
      throw new AppError("INVALID_URL", "Paste a YouTube link first", "The link field is empty. Paste a full YouTube video URL to get started.");
    }
    const parsed = parseYouTubeUrl(body.url);
    const job = await createJob({
      sourceType: "youtube",
      sourceUrl: parsed.canonicalUrl,
      title: "YouTube video",
      message: "Looking up the video…",
      options,
    });
    enqueueJob(job.id, () => runJob(job.id));
    return NextResponse.json({ id: job.id }, { status: 202 });
  } catch (err) {
    const status = err instanceof AppError && err.code === "FILE_TOO_LARGE" ? 413 : 400;
    return fail(err, status);
  }
}
