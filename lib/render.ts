import { promises as fs } from "node:fs";
import path from "node:path";
import { buildAss, type AssWord } from "./ass";
import { FFMPEG, FONT_DIR, PYTHON, ROOT, runFfmpeg, runProcess } from "./ffmpeg";
import type { AnalysisFile, CaptionLanguage, ClipVariant, SelectorClip, TextOverlay, Variant } from "./types";

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function sanitizeWord(word: string): string {
  return word
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\uFE0F\u200D]/g, "")
    .replace(/[{}\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function wordsForClip(analysis: AnalysisFile | null, start: number, end: number): AssWord[] {
  const out: AssWord[] = [];
  if (!analysis?.segments) return out;
  for (const seg of analysis.segments) {
    const segStart = Math.max(start, seg.start);
    const segEnd = Math.min(end, seg.end);
    if (segEnd <= segStart) continue;

    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        const ws = Math.max(start, w.start);
        const we = Math.min(end, w.end);
        const text = sanitizeWord(w.word || "");
        if (!text || we - ws < 0.03) continue;
        out.push({ start: ws - start, end: we - start, word: text });
      }
    } else if (seg.text) {
      const tokens = sanitizeWord(seg.text).split(" ").filter(Boolean);
      if (tokens.length === 0) continue;
      const span = segEnd - segStart;
      const weights = tokens.map((t) => Math.max(1, t.length));
      const total = weights.reduce((a, b) => a + b, 0);
      let cursor = segStart;
      tokens.forEach((token, idx) => {
        const d = (span * weights[idx]) / total;
        out.push({ start: cursor - start, end: cursor + d - start, word: token });
        cursor += d;
      });
    }
  }
  return out;
}

export interface RenderClipOptions {
  jobDir: string;
  sourceName: string;
  sourceWidth: number;
  sourceHeight: number;
  hasAudio: boolean;
  clip: SelectorClip;
  rank: number;
  total: number;
  clipId: string;
  analysis: AnalysisFile | null;
  captionLanguage?: CaptionLanguage;
  format: Variant;
  textOverlay: TextOverlay;
}

interface ReframeCrop {
  mode: string;
  cropW: number;
  cropH: number;
  xExpr: string;
}

function staticCenterCrop(sourceWidth: number, sourceHeight: number): ReframeCrop {
  const cropW = even(Math.min(sourceWidth, (sourceHeight * 9) / 16));
  return {
    mode: "center-fallback",
    cropW,
    cropH: even(sourceHeight),
    xExpr: String(Math.max(0, Math.round((sourceWidth - cropW) / 2))),
  };
}

function verticalFilter(
  clipId: string,
  srcAspect: number,
  sourceWidth: number,
  sourceHeight: number,
  reframe: ReframeCrop | null,
  textOverlay: TextOverlay,
): string {
  const showTitle = textOverlay === "full" || textOverlay === "title";
  const showCaptions = textOverlay === "full" || textOverlay === "captions";
  const effects = [
    showTitle ? "drawbox=x=64:y=54:w=14:h=46:color=0xD7FF3F@1:t=fill" : null,
    showCaptions ? `subtitles=filename=clips/${clipId}-vertical.ass:fontsdir=${FONT_DIR}` : null,
  ].filter(Boolean);
  const tail = effects.length > 0 ? `,${effects.join(",")}` : "";
  if (srcAspect < 1.15) {
    return (
      `[0:v]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1` +
      `${tail}[v]`
    );
  }
  const crop = reframe && reframe.cropW > 0 && reframe.cropH > 0 ? reframe : staticCenterCrop(sourceWidth, sourceHeight);
  return (
    `[0:v]crop=w=${crop.cropW}:h=${crop.cropH}:x='${crop.xExpr}':y=0,` +
    `scale=1080:1920:flags=lanczos,setsar=1` +
    `${tail}[v]`
  );
}

async function focusReframe(opts: RenderClipOptions, clipId: string): Promise<ReframeCrop | null> {
  const width = even(opts.sourceWidth);
  const height = even(opts.sourceHeight);
  if (width / Math.max(1, height) < 1.15) return null;
  try {
    const res = await runProcess(
      PYTHON,
      [
        path.join(ROOT, "worker", "reframe.py"),
        "--ffmpeg", FFMPEG,
        "--input", path.join(opts.jobDir, opts.sourceName),
        "--start", opts.clip.start.toFixed(3),
        "--duration", (opts.clip.end - opts.clip.start).toFixed(3),
        "--width", String(width),
        "--height", String(height),
      ],
      { cwd: ROOT, timeoutMs: 90_000 },
    );
    const line = res.stdout.trim().split("\n").filter(Boolean).pop();
    if (res.code === 0 && line) {
      const parsed = JSON.parse(line) as Partial<ReframeCrop>;
      if (parsed.cropW && parsed.cropH && typeof parsed.xExpr === "string") {
        return {
          mode: parsed.mode || "focus",
          cropW: Math.min(width, even(parsed.cropW)),
          cropH: Math.min(height, even(parsed.cropH)),
          xExpr: parsed.xExpr,
        };
      }
    }
  } catch (err) {
    console.warn(`[snipwave ${clipId}] focus reframe fell back to centre crop:`, err instanceof Error ? err.message : err);
  }
  return null;
}

function wideFilter(clipId: string, textOverlay: TextOverlay): string {
  const showTitle = textOverlay === "full" || textOverlay === "title";
  const showCaptions = textOverlay === "full" || textOverlay === "captions";
  const sub = `subtitles=filename=clips/${clipId}-wide.ass:fontsdir=${FONT_DIR}`;
  if (!showTitle) {
    const parts = [
      `[0:v]split=2[bgs][fgs]`,
      `[bgs]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,gblur=sigma=24,eq=brightness=-0.36:saturation=0.70[bg]`,
      `[fgs]scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[fg]`,
      `[bg][fg]overlay=x=(W-w)/2:y=(H-h)/2${showCaptions ? `,${sub}` : ""}[v]`,
    ];
    return parts.join(";");
  }
  const parts = [
    `[0:v]split=2[bgs][fgs]`,
    `[bgs]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,gblur=sigma=24,eq=brightness=-0.36:saturation=0.70[bg]`,
    `[fgs]scale=1180:664:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1[fg]`,
    `[bg][fg]overlay=x=660+(1260-w)/2:y=96+(664-h)/2,` +
      `drawbox=x=0:y=0:w=660:h=1080:color=0x111111@1:t=fill,` +
      `drawbox=x=64:y=42:w=14:h=46:color=0xD7FF3F@1:t=fill,` +
      `drawbox=x=660:y=0:w=6:h=1080:color=0xD7FF3F@0.9:t=fill` +
      (showCaptions ? `,drawbox=x=660:y=860:w=1260:h=220:color=0x000000@0.55:t=fill,${sub}` : "") +
      `[v]`,
  ];
  return parts.join(";");
}

async function renderVariant(opts: RenderClipOptions, variant: Variant, srcAspect: number): Promise<ClipVariant> {
  const { jobDir, sourceName, clip, clipId, rank, total, durationLabel } = optsWithDuration(opts);
  const words = wordsForClip(opts.analysis, clip.start, clip.end);
  if (opts.textOverlay !== "none") {
    const ass = buildAss({
      variant,
      duration: durationLabel,
      rank,
      total,
      hook: clip.hook,
      captionLanguage: opts.captionLanguage,
      textOverlay: opts.textOverlay,
      words,
    });
    const assRel = `clips/${clipId}-${variant}.ass`;
    await fs.writeFile(path.join(jobDir, assRel), ass, "utf8");
  }

  let filter: string;
  if (variant === "vertical") {
    const reframe = await focusReframe(opts, clipId);
    filter = verticalFilter(clipId, srcAspect, opts.sourceWidth, opts.sourceHeight, reframe, opts.textOverlay);
  } else {
    filter = wideFilter(clipId, opts.textOverlay);
  }

  const outRel = `clips/${clipId}-${variant}.mp4`;
  const args: string[] = [
    "-y",
    "-ss",
    clip.start.toFixed(3),
    "-i",
    sourceName,
    "-t",
    durationLabel.toFixed(3),
    "-filter_complex",
    filter,
    "-map",
    "[v]",
  ];
  if (opts.hasAudio) {
    args.push("-map", "0:a?", "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-ar", "48000");
  }
  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "22",
    "-pix_fmt",
    "yuv420p",
    "-threads",
    "2",
    "-movflags",
    "+faststart",
    outRel,
  );
  await runFfmpeg(args, { cwd: jobDir, timeoutMs: 10 * 60 * 1000 });

  const posterRel = `clips/${clipId}-${variant}.jpg`;
  const at = Math.min(1.0, Math.max(0.15, durationLabel * 0.2));
  await runFfmpeg(
    [
      "-y",
      "-ss",
      at.toFixed(2),
      "-i",
      outRel,
      "-frames:v",
      "1",
      "-vf",
      variant === "vertical" ? "scale=540:-2" : "scale=960:-2",
      "-q:v",
      "4",
      posterRel,
    ],
    { cwd: jobDir, timeoutMs: 60_000 },
  );

  const stat = await fs.stat(path.join(jobDir, outRel));
  return { file: outRel, poster: posterRel, bytes: stat.size };
}

function optsWithDuration(opts: RenderClipOptions): RenderClipOptions & { durationLabel: number } {
  return { ...opts, durationLabel: Math.max(0.5, opts.clip.end - opts.clip.start) };
}

export async function renderClip(opts: RenderClipOptions): Promise<Partial<Record<Variant, ClipVariant>>> {
  await fs.mkdir(path.join(opts.jobDir, "clips"), { recursive: true });
  const srcAspect = opts.sourceWidth / Math.max(1, opts.sourceHeight);
  const variant = opts.format;
  return { [variant]: await renderVariant(opts, variant, srcAspect) };
}
