import { promises as fs } from "node:fs";
import path from "node:path";
import { AppError, toJobError } from "./errors";
import { jobOptions } from "./options";
import {
  PYTHON,
  ROOT,
  detectScenes,
  extractAudio,
  makeThumbnail,
  normalizeSource,
  probeMedia,
  runProcess,
} from "./ffmpeg";
import { DATA_ROOT, jobDir, jobFile, readJob, updateJob } from "./jobs";
import { renderClip } from "./render";
import type {
  AnalysisFile,
  Clip,
  Job,
  JobStage,
  SelectorOutput,
  SelectorClip,
} from "./types";
import { fetchYouTubeMeta, parseYouTubeUrl, youtubeFailure, ytDlpFfmpegDir, type ParsedYouTube } from "./youtube";
import { fetchYouTubeDuration, runLongYouTube } from "./longvideo";

const MAX_DURATION_MIN = Math.max(1, Number(process.env.MAX_DURATION_MINUTES || 45));
const MIN_DURATION_SEC = 8;

function log(jobId: string, message: string): void {
  console.log(`[snipwave ${jobId}] ${message}`);
}

async function setJob(id: string, patch: Partial<Job>): Promise<Job> {
  return updateJob(id, patch);
}

function relativeToJob(id: string, file: string): string {
  return path.relative(jobDir(id), file) || path.basename(file);
}

async function downloadThumbnail(url: string | undefined, dest: string): Promise<boolean> {
  if (!url) return false;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const type = res.headers.get("content-type") || "";
    if (!res.ok || !type.startsWith("image/")) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 500) return false;
    await fs.writeFile(dest, buf);
    return true;
  } catch {
    return false;
  }
}

async function downloadYouTube(
  id: string,
  parsed: ParsedYouTube,
  output: string,
  onPercent: (pct: number) => void,
): Promise<void> {
  const args = [
    "-m",
    "yt_dlp",
    "--no-playlist",
    "--no-warnings",
    "--newline",
    "--no-progress",
    "--ffmpeg-location",
    ytDlpFfmpegDir(),
    "-f",
    "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]",
    "--merge-output-format",
    "mp4",
    "--retries",
    "3",
    "-o",
    output,
  ];
  const cookies = process.env.YTDLP_COOKIES_FILE;
  if (cookies) args.push("--cookies", cookies);
  args.push(parsed.canonicalUrl);

  let lastPct = -1;
  let tail = "";
  const onLine = (line: string) => {
    if (line.trim()) tail = (tail + "\n" + line).slice(-6000);
    const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
    if (m) {
      const pct = Math.max(0, Math.min(100, Number(m[1])));
      if (pct - lastPct >= 2 || pct === 100) {
        lastPct = pct;
        onPercent(pct);
      }
    }
  };

  const res = await runProcess(PYTHON, args, {
    timeoutMs: 15 * 60 * 1000,
    onStdoutLine: onLine,
    onStderrLine: onLine,
  });

  let ok = res.code === 0;
  if (ok) {
    try {
      const stat = await fs.stat(output);
      ok = stat.size > 1024;
    } catch {
      ok = false;
    }
  }
  if (ok) return;

  await fs.rm(output, { force: true }).catch(() => {});
  const hay = `${res.stderr}\n${res.stdout}\n${tail}`.toLowerCase();
  const detail = (tail || res.stderr || "").trim().split("\n").slice(-2).join(" ").slice(0, 260);
  throw youtubeFailure(hay, detail || `yt-dlp exited with code ${res.code}`);
}

async function transcribe(id: string, job: Job, duration: number, hasAudio: boolean): Promise<AnalysisFile> {
  const analysisPath = jobFile(id, "analysis.json");
  if (!hasAudio) {
    const empty: AnalysisFile = { segments: [], language: undefined, model: "none" };
    await fs.writeFile(analysisPath, JSON.stringify(empty), "utf8");
    return empty;
  }

  const model = process.env.WHISPER_MODEL || "base";
  const args = [
    path.join(ROOT, "worker", "analyze.py"),
    jobFile(id, "audio.wav"),
    analysisPath,
    "--model",
    model,
    "--models-dir",
    path.join(DATA_ROOT, "models"),
    "--duration",
    String(duration),
    "--caption-language",
    jobOptions(job).captionLanguage,
  ];
  let lastError = "";
  let lastFraction = -1;
  let lastWrite = 0;

  await setJob(id, {
    stage: "transcribing",
    progress: 38,
    message: "Warming up the speech model…",
  });

  const res = await runProcess(PYTHON, args, {
    timeoutMs: 35 * 60 * 1000,
    onStdoutLine(line) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let msg: { type?: string; fraction?: number; message?: string };
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.type === "status" && msg.message) {
        void setJob(id, { message: msg.message });
      } else if (msg.type === "error") {
        lastError = msg.message || "Transcription failed";
      } else if (msg.type === "progress" && typeof msg.fraction === "number") {
        const fraction = Math.max(0, Math.min(1, msg.fraction));
        if (fraction - lastFraction >= 0.015 || fraction >= 0.999) {
          lastFraction = fraction;
          const now = Date.now();
          if (now - lastWrite > 500 || fraction >= 0.999) {
            lastWrite = now;
            void setJob(id, {
              progress: Math.round(38 + fraction * 24),
              message: `Transcribing speech… ${Math.round(fraction * 100)}%`,
            });
          }
        }
      }
    },
  });

  try {
    const raw = await fs.readFile(analysisPath, "utf8");
    const parsed = JSON.parse(raw) as AnalysisFile;
    if (res.code !== 0 && !parsed.segments?.length) throw new Error(lastError || "worker failed");
    return parsed;
  } catch (err) {
    const detail = lastError || (err instanceof Error ? err.message : "worker failed");
    const warnings = [...(job.warnings || []), `Speech transcription was unavailable (${detail.slice(0, 140)}). Clips were picked from audio energy and visual pacing instead.`];
    const empty: AnalysisFile = { segments: [], model: "fallback" };
    await fs.writeFile(analysisPath, JSON.stringify(empty), "utf8");
    await setJob(id, { warnings });
    return empty;
  }
}

export async function runJob(id: string): Promise<void> {
  const startedAt = Date.now();
  try {
    let job = await readJob(id);
    if (!job) return;
    const dir = jobDir(id);
    await fs.mkdir(dir, { recursive: true });

    // ------------------------------------------------------------------ ingest
    await setJob(id, {
      stage: "ingesting",
      progress: 2,
      message: job.sourceType === "youtube" ? "Looking up the video…" : job.sourceType === "demo" ? "Setting up the demo video…" : "Opening your upload…",
    });

    let inputAbs: string;
    if (job.sourceType === "demo") {
      const demoFile = path.join(ROOT, "public", "demo", "demo.mp4");
      try {
        await fs.access(demoFile);
      } catch {
        throw new AppError("DEMO_MISSING", "The demo video isn't bundled", "The demo file is missing from this installation. Paste a YouTube link or upload a video instead.", {
          canUpload: false,
          canRetry: false,
        });
      }
      inputAbs = jobFile(id, "source-demo.mp4");
      await fs.copyFile(demoFile, inputAbs);
      await setJob(id, { progress: 10, message: "Loaded the demo video." });
    } else if (job.sourceType === "upload") {
      const files = await fs.readdir(dir);
      const found = files.find((f) => f.startsWith("source-upload."));
      if (!found) {
        throw new AppError("NO_FILE", "No video file arrived", "The upload didn't reach the server. Pick the file again.", {
          canUpload: true,
          canRetry: false,
        });
      }
      inputAbs = path.join(dir, found);
      await setJob(id, { progress: 10, message: "Upload received. Checking the file…" });
    } else {
      const parsed = parseYouTubeUrl(job.sourceUrl || "");
      await setJob(id, { progress: 4, message: "Asking YouTube about this video…" });
      const meta = await fetchYouTubeMeta(parsed.videoId);
      const thumbOk = await downloadThumbnail(meta.thumbnailUrl, jobFile(id, "source.jpg"));
      const updates: Partial<Job> = {};
      if (meta.title) updates.title = meta.title;
      if (meta.author) updates.author = meta.author;
      if (meta.thumbnailUrl) updates.thumbnailUrl = meta.thumbnailUrl;
      if (thumbOk) updates.thumb = "source.jpg";
      if (Object.keys(updates).length) {
        job = await setJob(id, updates);
      }
      const lengthInfo = await fetchYouTubeDuration(parsed);
      if (lengthInfo.duration > MAX_DURATION_MIN * 60) {
        await runLongYouTube(id, job, parsed, lengthInfo.duration, meta, startedAt);
        return;
      }
      await setJob(id, { progress: 5, message: "Downloading the video from YouTube…" });
      inputAbs = jobFile(id, "source-download.mp4");
      await downloadYouTube(id, parsed, inputAbs, (pct) => {
        void setJob(id, {
          progress: Math.round(5 + pct * 0.22),
          message: `Downloading from YouTube… ${Math.round(pct)}%`,
        });
      });
      await setJob(id, { progress: 27, message: "Video downloaded. Checking it over…" });
    }

    // ---------------------------------------------------------------- preparing
    await setJob(id, { stage: "preparing", progress: 28, message: "Reading the video's format and length…" });
    const inputRel = relativeToJob(id, inputAbs);
    const rawInfo = await probeMedia(inputAbs);

    if (rawInfo.duration < MIN_DURATION_SEC) {
      throw new AppError(
        "TOO_SHORT",
        "That video is too short to clip",
        `Clips need at least ${MIN_DURATION_SEC} seconds of footage. Try a video that's at least that long.`,
        { canUpload: true, canRetry: false },
      );
    }
    if (rawInfo.duration > MAX_DURATION_MIN * 60) {
      const mins = Math.round(rawInfo.duration / 60);
      throw new AppError(
        "TOO_LONG",
        `That video is ${mins} minutes long`,
        `Snipwave keeps things fast by handling videos up to ${MAX_DURATION_MIN} minutes. Trim the source or raise MAX_DURATION_MINUTES on the server.`,
        { canUpload: true, canRetry: false },
      );
    }

    const sourceAbs = await normalizeSource(inputAbs, jobFile(id, "source.mp4"), rawInfo, (fraction) => {
      void setJob(id, {
        progress: Math.round(28 + fraction * 7),
        message: fraction > 0 ? `Optimising the source video… ${Math.round(fraction * 100)}%` : "Optimising the source video…",
      });
    });
    const info = sourceAbs === inputAbs ? rawInfo : await probeMedia(sourceAbs);
    const sourceName = relativeToJob(id, sourceAbs);

    let thumb = job.thumb;
    if (!thumb) {
      const thumbOk = await makeThumbnail(sourceAbs, jobFile(id, "source.jpg"), info.duration);
      if (thumbOk) thumb = "source.jpg";
    }

    await setJob(id, {
      progress: 36,
      message: "Pulling out the audio track…",
      title: job.title === "Untitled video" ? path.basename(inputAbs).replace(/\.[a-z0-9]+$/i, "") || job.title : job.title,
      thumb,
      duration: Math.round(info.duration * 10) / 10,
      width: info.width,
      height: info.height,
      sourceWidth: info.width,
      sourceHeight: info.height,
    });

    const audioAbs = jobFile(id, "audio.wav");
    const hasAudio = info.hasAudio ? await extractAudio(sourceAbs, audioAbs) : false;

    // -------------------------------------------------------------- transcribe
    job = (await readJob(id))!;
    const options = jobOptions(job);
    const analysis = await transcribe(id, job, info.duration, hasAudio);
    const language =
      analysis.language && analysis.segments.some((s) => s.text?.trim()) ? analysis.language : undefined;

    await setJob(id, {
      stage: "analyzing",
      progress: 64,
      message: "Measuring audio peaks and visual pacing…",
      language,
    });

    // ---------------------------------------------------------------- scoring
    const scenes = await detectScenes(sourceAbs, 150_000);
    const scenesPath = jobFile(id, "scenes.json");
    await fs.writeFile(scenesPath, JSON.stringify(scenes), "utf8");

    await setJob(id, { progress: 69, message: "Scoring hooks, laughs and payoff lines…" });
    const clipsJson = jobFile(id, "clips.json");
    const sel = await runProcess(
      PYTHON,
      [
        path.join(ROOT, "worker", "select_clips.py"),
        "--analysis",
        jobFile(id, "analysis.json"),
        "--audio",
        audioAbs,
        "--scenes",
        scenesPath,
        "--duration",
        String(info.duration),
        "--count",
        String(options.clipCount),
        "--out",
        clipsJson,
      ],
      { timeoutMs: 10 * 60 * 1000 },
    );
    if (sel.code !== 0) {
      const detail = (sel.stderr || sel.stdout || "").trim().split("\n").slice(-2).join(" ").slice(0, 240);
      throw new AppError(
        "SELECT_FAILED",
        "The moment finder couldn't read this video",
        "We couldn't score this video's moments. Try again, or use a different file.",
        { hint: detail || `selector exited with ${sel.code}`, canRetry: true, canUpload: true },
      );
    }
    let selection: SelectorOutput;
    try {
      selection = JSON.parse(await fs.readFile(clipsJson, "utf8")) as SelectorOutput;
    } catch {
      throw new AppError("SELECT_FAILED", "The moment finder returned nothing", "We couldn't read the scored moments for this video.", {
        canRetry: true,
        canUpload: true,
      });
    }
    const selected: SelectorClip[] = selection.clips || [];
    if (selected.length === 0) {
      throw new AppError(
        "NO_CLIPS",
        "No usable moments in this video",
        "The video is too short or too empty to cut clips from. Try a longer video with speech, music or movement.",
        { canUpload: true, canRetry: false },
      );
    }

    // --------------------------------------------------------------- rendering
    await setJob(id, {
      stage: "rendering",
      progress: 75,
      message: `Found ${selected.length} strong moments. Rendering clip 1 of ${selected.length}…`,
      clips: [],
      clipCount: 0,
      totalClipSeconds: 0,
    });

    const rendered: Clip[] = [];
    let totalSeconds = 0;
    for (let i = 0; i < selected.length; i++) {
      const sc = selected[i];
      const clipId = String(i + 1).padStart(2, "0");
      const variants = await renderClip({
        jobDir: dir,
        sourceName,
        sourceWidth: info.width,
        sourceHeight: info.height,
        hasAudio,
        clip: sc,
        rank: i + 1,
        total: selected.length,
        clipId,
        analysis,
        captionLanguage: options.captionLanguage,
        format: options.format,
        textOverlay: options.textOverlay,
      });
      const duration = Math.round((sc.end - sc.start) * 10) / 10;
      const clip: Clip = {
        id: clipId,
        rank: i + 1,
        start: Math.round(sc.start * 100) / 100,
        end: Math.round(sc.end * 100) / 100,
        duration,
        score: sc.score,
        hook: sc.hook,
        summary: sc.summary,
        transcript: sc.transcript,
        reasons: sc.reasons || [],
        metrics: sc.metrics,
        words: sc.words || 0,
        hasSpeech: Boolean(sc.hasSpeech),
        vertical: variants.vertical,
        wide: variants.wide,
      };
      rendered.push(clip);
      totalSeconds += duration;
      await setJob(id, {
        clips: rendered,
        clipCount: rendered.length,
        totalClipSeconds: Math.round(totalSeconds * 10) / 10,
        progress: Math.min(99, Math.round(75 + ((i + 1) / selected.length) * 24)),
        message: i + 1 < selected.length ? `Rendered clip ${i + 1} of ${selected.length}. Cutting the next one…` : "Finishing up…",
      });
    }

    await setJob(id, {
      stage: "done",
      progress: 100,
      message: `${rendered.length} clips ready to post.`,
      clips: rendered,
      clipCount: rendered.length,
      totalClipSeconds: Math.round(totalSeconds * 10) / 10,
      processingMs: Date.now() - startedAt,
      language,
      warnings: (await readJob(id))?.warnings,
    });
    log(id, `done in ${((Date.now() - startedAt) / 1000).toFixed(1)}s with ${rendered.length} clips`);
  } catch (err) {
    const jobError = toJobError(err);
    const current = await readJob(id).catch(() => null);
    const failedStage: JobStage = "failed";
    console.error(`[snipwave ${id}] failed:`, err instanceof Error ? err.message : err);
    await setJob(id, {
      stage: failedStage,
      message: jobError.title,
      error: jobError,
      warnings: current?.warnings,
      processingMs: Date.now() - startedAt,
    }).catch(() => {});
  }
}
