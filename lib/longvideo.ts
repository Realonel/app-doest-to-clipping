import { promises as fs } from "node:fs";
import path from "node:path";
import { AppError } from "./errors";
import { FFMPEG, PYTHON, ROOT, probeMedia, runFfmpeg, runProcess } from "./ffmpeg";
import { DATA_ROOT, jobFile, readJob, updateJob } from "./jobs";
import { jobOptions } from "./options";
import { renderClip } from "./render";
import type {
  AnalysisFile,
  AnalysisSegment,
  CaptionLanguage,
  Clip,
  Job,
  SelectorClip,
  SelectorOutput,
} from "./types";
import { youtubeFailure, ytDlpArgs, type ParsedYouTube } from "./youtube";

const AUDIO_FORMAT = "ba[abr<=64][ext=m4a]/ba[abr<=64]/ba[ext=m4a]/ba";
const MIN_DURATION_SEC = 8;

export interface LongVideoMeta {
  title?: string;
  author?: string;
  thumbnailUrl?: string;
}

export async function fetchYouTubeDuration(parsed: ParsedYouTube): Promise<{ duration: number; isLive: boolean }> {
  await fs.mkdir(DATA_ROOT, { recursive: true });
  const res = await runProcess(
    PYTHON,
    ytDlpArgs(parsed, ["--skip-download", "--print", "%(duration)s %(is_live)s"]),
    { timeoutMs: 90_000 },
  );
  if (res.code !== 0) {
    const hay = `${res.stderr}\n${res.stdout}`.toLowerCase();
    const detail = (res.stderr || res.stdout || "").trim().split("\n").slice(-2).join(" ").slice(0, 260);
    throw youtubeFailure(hay, detail || `yt-dlp exited with code ${res.code}`);
  }
  const line = res.stdout.trim().split("\n").filter(Boolean).pop() || "";
  const [durRaw, liveRaw] = line.split(/\s+/);
  const duration = Number(durRaw);
  const isLive = liveRaw === "True" || liveRaw === "true";
  if (isLive || !Number.isFinite(duration) || duration <= 0) {
    throw new AppError(
      "YOUTUBE_UNAVAILABLE",
      isLive ? "Live streams can't be clipped yet" : "That video has no readable length",
      "Wait until the stream has ended and is saved as a normal video, then paste the link again.",
      { canUpload: true, canRetry: false },
    );
  }
  return { duration, isLive };
}

function cleanCaptionText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function parseJson3Captions(raw: string): AnalysisSegment[] {
  let data: { events?: Array<{ tStartMs?: number; dDurationMs?: number; segs?: Array<{ utf8?: string; tOffsetMs?: number }> }> };
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const segments: AnalysisSegment[] = [];
  let lastText = "";
  for (const event of data.events || []) {
    const startMs = Number(event.tStartMs);
    if (!Number.isFinite(startMs)) continue;
    const segs = event.segs || [];
    const text = cleanCaptionText(segs.map((s) => s.utf8 || "").join(""));
    if (!text) continue;
    const start = Math.max(0, startMs / 1000);
    const end = Math.max(start + 0.2, (startMs + Math.max(0, Number(event.dDurationMs) || 0)) / 1000);
    const words: NonNullable<AnalysisSegment["words"]> = [];
    segs.forEach((seg, si) => {
      const tokenText = cleanCaptionText(seg.utf8 || "");
      if (!tokenText) return;
      const ws = Math.max(start, (startMs + Math.max(0, Number(seg.tOffsetMs) || 0)) / 1000);
      const nextSeg = segs.slice(si + 1).find((n) => cleanCaptionText(n.utf8 || ""));
      const we = nextSeg
        ? Math.max(ws + 0.04, (startMs + Math.max(0, Number(nextSeg.tOffsetMs) || 0)) / 1000)
        : Math.max(ws + 0.04, end);
      const pieces = tokenText.split(" ");
      const pieceDur = Math.max(0.04, (we - ws) / pieces.length);
      pieces.forEach((piece, pi) => {
        words.push({ start: ws + pi * pieceDur, end: ws + (pi + 1) * pieceDur, word: piece });
      });
    });
    // YouTube auto-captions repeat the rolling line; extend the previous segment instead of duplicating it.
    if (text === lastText) continue;
    const prev = segments[segments.length - 1];
    if (prev && prev.text && text.startsWith(prev.text) && text.length > prev.text.length && start - prev.end < 2.5) {
      prev.end = end;
      prev.text = text;
      if (words.length) prev.words = words;
      lastText = text;
      continue;
    }
    segments.push({ start, end, text, ...(words.length ? { words } : {}) });
    lastText = text;
  }
  return segments;
}

function parseVttTime(stamp: string): number {
  const parts = stamp.replace(",", ".").split(":");
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) return 0;
  if (nums.length === 3) return nums[0] * 3600 + nums[1] * 60 + nums[2];
  if (nums.length === 2) return nums[0] * 60 + nums[1];
  return nums[0] || 0;
}

function parseVttCaptions(raw: string): AnalysisSegment[] {
  const segments: AnalysisSegment[] = [];
  const lines = raw.replace(/\r/g, "").split("\n");
  let current: { start: number; end: number; text: string[] } | null = null;
  let lastText = "";
  const flush = () => {
    if (!current) return;
    const text = cleanCaptionText(current.text.join(" "));
    if (text && text !== lastText && current.end > current.start) {
      segments.push({ start: current.start, end: current.end, text });
      lastText = text;
    }
    current = null;
  };
  for (const line of lines) {
    const m = line.match(/^(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3})\s+-->\s+(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3})/);
    if (m) {
      flush();
      current = { start: parseVttTime(m[1]), end: parseVttTime(m[2]), text: [] };
    } else if (current && line.trim() && !/^(WEBVTT|Kind:|Language:|NOTE)/.test(line.trim())) {
      current.text.push(line.replace(/<[^>]+>/g, "").trim());
    } else if (!line.trim() && current) {
      flush();
    }
  }
  flush();
  return segments;
}

export function parseYouTubeCaptions(raw: string, ext: string): AnalysisSegment[] {
  return ext === "json3" ? parseJson3Captions(raw) : parseVttCaptions(raw);
}

async function fetchCaptions(parsed: ParsedYouTube, dir: string): Promise<AnalysisSegment[]> {
  const subDir = path.join(dir, "subs");
  await fs.mkdir(subDir, { recursive: true });
  try {
    await runProcess(
      PYTHON,
      ytDlpArgs(parsed, [
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "en.*,hi.*,en,hi",
        "--sub-format",
        "json3/vtt",
        "-o",
        path.join(subDir, "captions"),
      ]),
      { timeoutMs: 120_000 },
    );
  } catch {
    return [];
  }
  let files: string[] = [];
  try {
    files = await fs.readdir(subDir);
  } catch {
    return [];
  }
  const usable = files.filter((f) => f.startsWith("captions") && (f.endsWith(".json3") || f.endsWith(".vtt")));
  if (!usable.length) return [];
  usable.sort((a, b) => {
    const score = (f: string) => (f.endsWith(".json3") ? 0 : 2) + (f.includes(".en") ? 0 : 1);
    return score(a) - score(b);
  });
  const chosen = usable[0];
  try {
    const raw = await fs.readFile(path.join(subDir, chosen), "utf8");
    return parseYouTubeCaptions(raw, chosen.endsWith(".json3") ? "json3" : "vtt");
  } catch {
    return [];
  }
}

async function downloadAudio(parsed: ParsedYouTube, dir: string, onProgress: (pct: number) => void): Promise<string> {
  const res = await runProcess(
    PYTHON,
    ytDlpArgs(parsed, [
      "-f",
      AUDIO_FORMAT,
      "-o",
      path.join(dir, "audio-download.%(ext)s"),
    ]),
    {
      timeoutMs: 20 * 60 * 1000,
      onStdoutLine(line) {
        const m = line.match(/^\[download\]\s+([\d.]+)%/);
        if (m) onProgress(Number(m[1]));
      },
    },
  );
  const files = (await fs.readdir(dir).catch(() => [])).filter(
    (f) => f.startsWith("audio-download.") && !f.endsWith(".part") && !f.endsWith(".ytdl"),
  );
  if (res.code !== 0 || !files.length) {
    const hay = `${res.stderr}\n${res.stdout}`.toLowerCase();
    const detail = (res.stderr || res.stdout || "").trim().split("\n").slice(-2).join(" ").slice(0, 240);
    throw youtubeFailure(hay, detail || `yt-dlp exited with code ${res.code}`);
  }
  return path.join(dir, files[0]);
}

async function extractLongAudio(audioFile: string, wavPath: string): Promise<boolean> {
  try {
    await runFfmpeg(["-y", "-i", audioFile, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavPath], {
      timeoutMs: 15 * 60 * 1000,
    });
    return true;
  } catch {
    return false;
  }
}

async function downloadSection(
  parsed: ParsedYouTube,
  dir: string,
  clipId: string,
  start: number,
  end: number,
): Promise<string | null> {
  const maxHeight = process.env.LONG_CLIP_MAX_HEIGHT || "1080";
  const format = `bv*[height<=${maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${maxHeight}][ext=mp4]/bv*[height<=${maxHeight}]+ba/b[height<=${maxHeight}]`;
  const template = path.join(dir, `clip-${clipId}.%(ext)s`);
  const range = `*${Math.max(0, start).toFixed(3)}-${Math.max(start + 1, end).toFixed(3)}`;
  try {
    const res = await runProcess(
      PYTHON,
      ytDlpArgs(parsed, [
        "-f",
        format,
        "--merge-output-format",
        "mp4",
        "--download-sections",
        range,
        "--force-keyframes-at-cuts",
        "--retries",
        "3",
        "-o",
        template,
      ]),
      { timeoutMs: 6 * 60 * 1000 },
    );
    if (res.code !== 0) {
      console.warn(`[snipwave long] section ${range} failed:`, res.stderr.trim().split("\n").slice(-1)[0]);
      return null;
    }
  } catch (err) {
    console.warn(`[snipwave long] section ${range} failed:`, err instanceof Error ? err.message : err);
    return null;
  }
  const files = (await fs.readdir(dir).catch(() => [])).filter(
    (f) => f.startsWith(`clip-${clipId}.`) && !f.endsWith(".part") && !f.endsWith(".ytdl"),
  );
  if (!files.length) return null;
  files.sort((a, b) => (a.endsWith(".mp4") ? -1 : 0) - (b.endsWith(".mp4") ? -1 : 0));
  return path.join(dir, files[0]);
}

async function sliceAudio(wavPath: string, outPath: string, start: number, duration: number): Promise<boolean> {
  try {
    await runFfmpeg(
      ["-y", "-ss", Math.max(0, start).toFixed(3), "-t", Math.max(1, duration).toFixed(3), "-i", wavPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", outPath],
      { timeoutMs: 120_000 },
    );
    const stat = await fs.stat(outPath);
    return stat.size > 1000;
  } catch {
    return false;
  }
}

async function transcribeWindow(
  jobId: string,
  wavPath: string,
  outPath: string,
  duration: number,
  captionLanguage: CaptionLanguage,
): Promise<AnalysisFile | null> {
  const model = process.env.WHISPER_MODEL || "base";
  let lastError = "";
  try {
    const res = await runProcess(
      PYTHON,
      [
        path.join(ROOT, "worker", "analyze.py"),
        wavPath,
        outPath,
        "--model",
        model,
        "--models-dir",
        path.join(DATA_ROOT, "models"),
        "--duration",
        String(duration),
        "--caption-language",
        captionLanguage,
      ],
      {
        timeoutMs: 12 * 60 * 1000,
        onStdoutLine(line) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("{")) return;
          try {
            const msg = JSON.parse(trimmed) as { type?: string; message?: string };
            if (msg.type === "error") lastError = msg.message || "Transcription failed";
          } catch {
            // ignore non-JSON progress lines
          }
        },
      },
    );
    if (res.code !== 0 && !(await fs.stat(outPath).catch(() => null))) {
      throw new Error(lastError || `analyze.py exited with code ${res.code}`);
    }
    const parsed = JSON.parse(await fs.readFile(outPath, "utf8")) as AnalysisFile;
    if (!parsed.segments) parsed.segments = [];
    return parsed;
  } catch (err) {
    const detail = lastError || (err instanceof Error ? err.message : "worker failed");
    console.warn(`[snipwave ${jobId}] window transcription skipped:`, detail);
    return null;
  }
}

export async function runLongYouTube(
  id: string,
  job: Job,
  parsed: ParsedYouTube,
  duration: number,
  meta: LongVideoMeta,
  startedAt: number,
): Promise<void> {
  const dir = path.dirname(jobFile(id, "job.json"));
  const options = jobOptions(job);
  const setJob = (patch: Partial<Job>) => updateJob(id, patch);
  const warnings: string[] = [];

  if (duration < MIN_DURATION_SEC) {
    throw new AppError(
      "TOO_SHORT",
      "That video is too short to clip",
      `Clips need at least ${MIN_DURATION_SEC} seconds of footage. Try a video that's at least that long.`,
      { canUpload: true, canRetry: false },
    );
  }

  const mins = Math.round(duration / 60);
  const lengthLabel = duration >= 3600 ? `${(duration / 3600).toFixed(1)} hours` : `${mins} minutes`;
  await setJob({
    stage: "ingesting",
    progress: 8,
    message: `Long video (${lengthLabel}) — reading captions and a small audio track first so only the best moments get downloaded…`,
    title: meta.title || job.title,
    author: meta.author || job.author,
    thumbnailUrl: meta.thumbnailUrl || job.thumbnailUrl,
    duration: Math.round(duration * 10) / 10,
  });

  const workDir = path.join(dir, "long");
  await fs.mkdir(workDir, { recursive: true });

  // Only the caption track and a low-bitrate audio track are fetched for the full video.
  let lastAudioPct = -1;
  const audioPromise = downloadAudio(parsed, workDir, (pct) => {
    const bucket = Math.floor(pct / 5) * 5;
    if (bucket === lastAudioPct) return;
    lastAudioPct = bucket;
    void setJob({
      progress: Math.round(8 + (pct / 100) * 24),
      message: `Fetching audio from the ${lengthLabel} video… ${Math.round(pct)}%`,
    }).catch(() => {});
  });
  const captionsPromise = fetchCaptions(parsed, workDir);
  const [audioFile, captionSegments] = await Promise.all([audioPromise, captionsPromise]);

  await setJob({
    stage: "preparing",
    progress: 35,
    message: "Measuring the full soundtrack so the best moments can be found…",
  });
  const fullWav = path.join(workDir, "audio.wav");
  const hasAudio = await extractLongAudio(audioFile, fullWav);
  let thumb = job.thumb;
  await setJob({ progress: 40, message: `Scoring ${captionSegments.length ? "speech, " : ""}laughs and audio peaks across the whole video…` });

  const analysisPath = path.join(workDir, "captions-analysis.json");
  const captionsAnalysis: AnalysisFile = { segments: captionSegments };
  await fs.writeFile(analysisPath, JSON.stringify(captionsAnalysis), "utf8");
  const emptyScenes = path.join(workDir, "scenes.json");
  await fs.writeFile(emptyScenes, "[]", "utf8");
  const clipsJson = path.join(workDir, "clips.json");

  const sel = await runProcess(
    PYTHON,
    [
      path.join(ROOT, "worker", "select_clips.py"),
      "--analysis",
      analysisPath,
      "--audio",
      hasAudio ? fullWav : "",
      "--scenes",
      emptyScenes,
      "--duration",
      String(duration),
      "--count",
      String(options.clipCount),
      "--out",
      clipsJson,
    ],
    { timeoutMs: 8 * 60 * 1000 },
  );
  if (sel.code !== 0) {
    const detail = (sel.stderr || sel.stdout || "").trim().split("\n").slice(-2).join(" ").slice(0, 240);
    throw new AppError(
      "SELECT_FAILED",
      "The moment finder couldn't read this video",
      "We couldn't score this long video's moments. Try again, or use a shorter video.",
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
  const selected: SelectorClip[] = (selection.clips || []).slice(0, options.clipCount);
  if (!selected.length) {
    throw new AppError(
      "NO_CLIPS",
      "No usable moments in this video",
      "The video is too short or too empty to cut clips from. Try a longer video with speech, music or movement.",
      { canUpload: true, canRetry: false },
    );
  }

  const windowsDir = path.join(workDir, "windows");
  await fs.mkdir(windowsDir, { recursive: true });
  await setJob({
    stage: "ingesting",
    progress: 46,
    message: `Found ${selected.length} strong moments across ${lengthLabel}. Downloading only those ${selected.length} short windows…`,
    clips: [],
    clipCount: 0,
    totalClipSeconds: 0,
  });

  const windowFiles: Array<string | null> = new Array(selected.length).fill(null);
  let nextIndex = 0;
  let finishedDownloads = 0;
  const workers = Math.min(2, selected.length);
  const downloadWorker = async () => {
    while (true) {
      const idx = nextIndex++;
      if (idx >= selected.length) return;
      const sc = selected[idx];
      const clipId = String(idx + 1).padStart(2, "0");
      const file = await downloadSection(parsed, windowsDir, clipId, sc.start, sc.end);
      windowFiles[idx] = file;
      finishedDownloads += 1;
      await setJob({
        progress: Math.round(46 + (finishedDownloads / selected.length) * 24),
        message: `Downloaded clip window ${finishedDownloads} of ${selected.length} from YouTube…`,
      }).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: workers }, () => downloadWorker()));

  const usable: Array<{ idx: number; file: string; info: Awaited<ReturnType<typeof probeMedia>> }> = [];
  for (let i = 0; i < selected.length; i++) {
    const file = windowFiles[i];
    if (!file) {
      warnings.push(`Clip ${i + 1} couldn't be fetched from YouTube and was skipped.`);
      continue;
    }
    try {
      const info = await probeMedia(file);
      if (info.duration < 1) throw new Error("empty section");
      usable.push({ idx: i, file, info });
    } catch {
      warnings.push(`Clip ${i + 1} couldn't be read after download and was skipped.`);
    }
  }
  if (!usable.length) {
    throw new AppError(
      "DOWNLOAD_FAILED",
      "YouTube didn't return any clip windows",
      "The long-video download didn't finish for any of the chosen moments. This is often temporary — try again, or upload the video instead.",
      { canRetry: true, canUpload: true },
    );
  }

  const firstInfo = usable[0].info;
  if (!thumb) {
    const thumbPath = jobFile(id, "source.jpg");
    const at = Math.min(1.0, Math.max(0.15, firstInfo.duration * 0.2));
    const thumbOk = await runFfmpeg(
      ["-y", "-ss", at.toFixed(2), "-i", usable[0].file, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", thumbPath],
      { timeoutMs: 60_000 },
    )
      .then(() => fs.stat(thumbPath))
      .then((s) => s.size > 500)
      .catch(() => false);
    if (thumbOk) thumb = "source.jpg";
  }
  const basePatch: Partial<Job> = {
    thumb,
    width: firstInfo.width,
    height: firstInfo.height,
    sourceWidth: firstInfo.width,
    sourceHeight: firstInfo.height,
  };

  const needCaptions = options.textOverlay === "full" || options.textOverlay === "captions";
  const analyses = new Map<number, AnalysisFile>();
  if (needCaptions) {
    await setJob({
      ...basePatch,
      stage: "transcribing",
      progress: 71,
      message: `Writing captions for the ${usable.length} chosen windows only…`,
    });
    let done = 0;
    let warnedWhisper = false;
    for (const item of usable) {
      const sc = selected[item.idx];
      const clipId = String(item.idx + 1).padStart(2, "0");
      const localDuration = Math.min(sc.end - sc.start, item.info.duration);
      const windowWav = path.join(windowsDir, `clip-${clipId}.wav`);
      const outPath = path.join(windowsDir, `clip-${clipId}.json`);
      let analysis: AnalysisFile | null = null;
      if (hasAudio && (await sliceAudio(fullWav, windowWav, sc.start, localDuration))) {
        analysis = await transcribeWindow(id, windowWav, outPath, localDuration, options.captionLanguage);
      }
      if (!analysis) {
        if (!warnedWhisper) {
          warnedWhisper = true;
          warnings.push("Speech captions couldn't be generated for this long video, so clips were cut without captions.");
        }
        analysis = { segments: [], model: "fallback" };
      }
      analyses.set(item.idx, analysis);
      done += 1;
      await setJob({
        progress: Math.round(71 + (done / usable.length) * 16),
        message: `Captioned clip ${done} of ${usable.length}…`,
      }).catch(() => {});
    }
  }

  await setJob({
    ...basePatch,
    stage: "rendering",
    progress: 87,
    message: `Found ${usable.length} strong moments. Rendering clip 1 of ${usable.length}…`,
    clips: [],
    clipCount: 0,
    totalClipSeconds: 0,
    warnings: warnings.length ? [...(job.warnings || []), ...warnings] : job.warnings,
  });

  const slots: Array<Clip | null> = new Array(usable.length).fill(null);
  let totalSeconds = 0;
  let finishedRender = 0;
  let nextRender = 0;
  const renderWorkers = Math.max(1, Math.min(2, Number(process.env.LONG_RENDER_WORKERS || 2), usable.length));
  const renderWorker = async () => {
    while (true) {
      const n = nextRender++;
      if (n >= usable.length) return;
      const item = usable[n];
      const sc = selected[item.idx];
      const clipId = String(n + 1).padStart(2, "0");
      const localDuration = Math.min(sc.end - sc.start, item.info.duration);
      const localClip: SelectorClip = { ...sc, start: 0, end: localDuration };
      const analysis = analyses.get(item.idx) || { segments: [], model: "none" };
      let variants: Awaited<ReturnType<typeof renderClip>>;
      try {
        variants = await renderClip({
          jobDir: dir,
          sourceName: path.relative(dir, item.file),
          sourceWidth: item.info.width,
          sourceHeight: item.info.height,
          hasAudio: item.info.hasAudio,
          clip: localClip,
          rank: n + 1,
          total: usable.length,
          clipId,
          analysis,
          captionLanguage: options.captionLanguage,
          format: options.format,
          textOverlay: options.textOverlay,
        });
      } catch (err) {
        warnings.push(`Clip ${n + 1} couldn't be rendered and was skipped.`);
        console.warn(`[snipwave ${id}] render failed for clip ${clipId}:`, err instanceof Error ? err.message : err);
        finishedRender += 1;
        continue;
      }
      const durationRounded = Math.round(localDuration * 10) / 10;
      slots[n] = {
        id: clipId,
        rank: n + 1,
        start: Math.round(sc.start * 100) / 100,
        end: Math.round(sc.end * 100) / 100,
        duration: durationRounded,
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
      totalSeconds += durationRounded;
      finishedRender += 1;
      const clipsReady = slots.filter((c): c is Clip => Boolean(c));
      await setJob({
        clips: clipsReady,
        clipCount: clipsReady.length,
        totalClipSeconds: Math.round(totalSeconds * 10) / 10,
        progress: Math.min(99, Math.round(87 + (finishedRender / usable.length) * 12)),
        message:
          finishedRender < usable.length
            ? `Rendered clip ${finishedRender} of ${usable.length}. Cutting the next one…`
            : "Finishing up…",
      }).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: renderWorkers }, () => renderWorker()));
  const rendered = slots.filter((c): c is Clip => Boolean(c));
  if (!rendered.length) {
    throw new AppError(
      "RENDER_FAILED",
      "The clips couldn't be rendered",
      "All clip windows downloaded, but none finished rendering. Try again or upload the video instead.",
      { canRetry: true, canUpload: true },
    );
  }

  // Keep the finished job light: drop the multi-hour wav and the fetched windows.
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});

  const finalJob = await readJob(id);
  await setJob({
    stage: "done",
    progress: 100,
    message: `${rendered.length} clips ready to post.`,
    clips: rendered,
    clipCount: rendered.length,
    totalClipSeconds: Math.round(totalSeconds * 10) / 10,
    processingMs: Date.now() - startedAt,
    language: captionSegments.length ? "auto" : undefined,
    warnings: finalJob?.warnings,
  });
  console.log(`[snipwave ${id}] long-video done in ${((Date.now() - startedAt) / 1000).toFixed(1)}s with ${rendered.length} clips`);
}
