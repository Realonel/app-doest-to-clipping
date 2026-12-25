import { promises as fs } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { AppError, toJobError } from "@/lib/errors";
import { createJob, DATA_ROOT, enqueueJob, jobFile, queuedJobCount } from "@/lib/jobs";
import { parseJobOptions } from "@/lib/options";
import { runJob } from "@/lib/pipeline";
import { clientKey, rateLimitState, recordHit } from "@/lib/ratelimit";
import { streamMultipartUpload } from "@/lib/upload";
import { parseYouTubeUrl } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function envInt(name: string, fallback: number, min: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed >= min ? Math.floor(parsed) : fallback;
}

const MAX_UPLOAD_MB = envInt("MAX_UPLOAD_MB", 500, 10);
const MAX_QUEUED_JOBS = envInt("MAX_QUEUED_JOBS", 8, 1);
const RATE_LIMIT_MAX_JOBS = envInt("RATE_LIMIT_JOBS_PER_15MIN", 10, 1);
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const ALLOWED_EXT = new Set(["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpeg", "mpg", "ts"]);

function fail(err: unknown, status = 400, headers?: Record<string, string>): NextResponse {
  const e = toJobError(err);
  return NextResponse.json({ error: e }, { status, headers });
}

function statusFor(err: unknown): number {
  if (err instanceof AppError) {
    if (err.code === "FILE_TOO_LARGE") return 413;
    if (err.code === "RATE_LIMITED" || err.code === "QUEUE_BUSY") return 429;
  }
  return 400;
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

function queueFullError(): AppError {
  return new AppError(
    "QUEUE_BUSY",
    "Snipwave is busy right now",
    "Several clips are already being made. Wait a minute, then try again.",
    { canRetry: true },
  );
}

function rateLimitedError(retryAfterSec: number): AppError {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  return new AppError(
    "RATE_LIMITED",
    "Too many clip requests",
    `You've started several clips in a row. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    { canRetry: true },
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const contentType = req.headers.get("content-type") || "";
  const key = clientKey(req);

  try {
    const preLimit = rateLimitState(key, RATE_LIMIT_MAX_JOBS, RATE_LIMIT_WINDOW_MS);
    if (preLimit.limited) throw rateLimitedError(preLimit.retryAfterSec);
    if (queuedJobCount() >= MAX_QUEUED_JOBS) throw queueFullError();

    if (contentType.includes("multipart/form-data")) {
      const maxBytes = MAX_UPLOAD_MB * 1024 * 1024;
      const upload = await streamMultipartUpload(req.body, contentType, path.join(DATA_ROOT, "tmp"), {
        maxFileBytes: maxBytes,
        maxBodyBytes: maxBytes + 2 * 1024 * 1024,
      });
      let tempPath = upload.file?.tempPath ?? null;
      try {
        if (!upload.file) {
          throw new AppError("NO_FILE", "No video file was attached", "Pick a video file to upload, then try again.", { canUpload: true });
        }
        if (upload.file.bytes === 0) {
          throw new AppError("EMPTY_FILE", "That file is empty", "Pick a video file with picture and sound, then try again.", { canUpload: true });
        }
        const ext = (upload.file.filename.split(".").pop() || "").toLowerCase();
        if (!ALLOWED_EXT.has(ext)) {
          throw new AppError(
            "UNSUPPORTED_FILE",
            "That file type isn't supported",
            "Upload an MP4, MOV, WebM, MKV, M4V, AVI or MPEG video file.",
            { canUpload: true },
          );
        }
        const options = optionsFrom({
          captionLanguage: upload.fields.captionLanguage,
          clipCount: upload.fields.clipCount,
          format: upload.fields.format,
          textOverlay: upload.fields.textOverlay,
        });
        if (queuedJobCount() >= MAX_QUEUED_JOBS) throw queueFullError();
        const job = await createJob({
          sourceType: "upload",
          title: cleanTitle(upload.file.filename),
          message: "Uploading your video…",
          options,
        });
        await fs.rename(upload.file.tempPath, jobFile(job.id, `source-upload.${ext}`));
        tempPath = null;
        await fs.appendFile(
          jobFile(job.id, "ingest.log"),
          `${new Date().toISOString()} upload ${upload.file.bytes} bytes ${ext}\n`,
        );
        recordHit(key, RATE_LIMIT_WINDOW_MS);
        enqueueJob(job.id, () => runJob(job.id));
        return NextResponse.json({ id: job.id }, { status: 202 });
      } finally {
        if (tempPath) await fs.unlink(tempPath).catch(() => {});
      }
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
      if (queuedJobCount() >= MAX_QUEUED_JOBS) throw queueFullError();
      const job = await createJob({
        sourceType: "demo",
        title: "The Five-Minute Creator Playbook",
        author: "Snipwave demo",
        message: "Setting up the demo video…",
        options,
      });
      recordHit(key, RATE_LIMIT_WINDOW_MS);
      enqueueJob(job.id, () => runJob(job.id));
      return NextResponse.json({ id: job.id }, { status: 202 });
    }

    if (typeof body.url !== "string" || !body.url.trim()) {
      throw new AppError("INVALID_URL", "Paste a YouTube link first", "The link field is empty. Paste a full YouTube video URL to get started.");
    }
    const parsed = parseYouTubeUrl(body.url);
    if (queuedJobCount() >= MAX_QUEUED_JOBS) throw queueFullError();
    const job = await createJob({
      sourceType: "youtube",
      sourceUrl: parsed.canonicalUrl,
      title: "YouTube video",
      message: "Looking up the video…",
      options,
    });
    recordHit(key, RATE_LIMIT_WINDOW_MS);
    enqueueJob(job.id, () => runJob(job.id));
    return NextResponse.json({ id: job.id }, { status: 202 });
  } catch (err) {
    const status = statusFor(err);
    const headers = status === 429 ? { "Retry-After": "60" } : undefined;
    return fail(err, status, headers);
  }
}
