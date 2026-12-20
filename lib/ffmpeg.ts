import { spawn } from "node:child_process";
import path from "node:path";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import { AppError } from "./errors";

export const FFMPEG = (ffmpegStatic as unknown as string | null) || "ffmpeg";
export const FFPROBE = ffprobeStatic.path || "ffprobe";
export const ROOT = process.cwd();
export const FONT_DIR = path.join(ROOT, "assets", "fonts");
export const PYTHON = process.env.SNIPWAVE_PYTHON || "python3";

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runProcess(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let outBuf = "";
    let errBuf = "";
    let timedOut = false;

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : null;

    const consume = (chunk: Buffer, which: "out" | "err") => {
      const text = chunk.toString("utf8");
      if (which === "out") {
        stdout = (stdout + text).slice(-200_000);
        outBuf += text;
        let nl = outBuf.indexOf("\n");
        while (nl >= 0) {
          const line = outBuf.slice(0, nl).replace(/\r$/, "");
          outBuf = outBuf.slice(nl + 1);
          opts.onStdoutLine?.(line);
          nl = outBuf.indexOf("\n");
        }
      } else {
        stderr = (stderr + text).slice(-40_000);
        errBuf += text;
        let nl = errBuf.search(/\r?\n/);
        while (nl >= 0) {
          const match = errBuf.match(/\r?\n/);
          const len = match ? match[0].length : 1;
          const line = errBuf.slice(0, nl);
          errBuf = errBuf.slice(nl + len);
          opts.onStderrLine?.(line);
          nl = errBuf.search(/\r?\n/);
        }
      }
    };

    child.stdout.on("data", (d: Buffer) => consume(d, "out"));
    child.stderr.on("data", (d: Buffer) => consume(d, "err"));

    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(new Error(`Could not start ${path.basename(cmd)}: ${err.message}`));
    });

    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (outBuf) opts.onStdoutLine?.(outBuf);
      if (errBuf) opts.onStderrLine?.(errBuf);
      if (timedOut) {
        reject(new Error(`${path.basename(cmd)} timed out after ${Math.round((opts.timeoutMs ?? 0) / 1000)}s`));
        return;
      }
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export async function runFfmpeg(args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const res = await runProcess(FFMPEG, ["-hide_banner", "-nostdin", ...args], opts);
  if (res.code !== 0) {
    const tail = res.stderr.trim().split("\n").slice(-4).join(" | ");
    throw new Error(`ffmpeg failed: ${tail || `exit ${res.code}`}`);
  }
  return res;
}

export interface MediaInfo {
  duration: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string | null;
  pixFmt: string | null;
  formatName: string;
  hasAudio: boolean;
  sizeBytes: number;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
}

interface ProbeResult {
  streams?: ProbeStream[];
  format?: { duration?: string; format_name?: string; size?: string };
}

function parseFps(rate?: string): number {
  if (!rate) return 0;
  const [a, b] = rate.split("/").map(Number);
  if (!b) return Number.isFinite(a) ? a : 0;
  return a / b;
}

export async function probeMedia(file: string): Promise<MediaInfo> {
  const res = await runProcess(FFPROBE, [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  if (res.code !== 0) {
    throw new AppError(
      "UNSUPPORTED_MEDIA",
      "That file isn't a video we can read",
      "The file could not be opened as video or audio. Try an MP4, MOV, WebM or MKV file.",
      { canUpload: true },
    );
  }
  let data: ProbeResult;
  try {
    data = JSON.parse(res.stdout) as ProbeResult;
  } catch {
    throw new AppError("UNSUPPORTED_MEDIA", "That file isn't a video we can read", "The file's metadata could not be read.", {
      canUpload: true,
    });
  }
  const streams = data.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && (s.width ?? 0) > 0);
  const audio = streams.find((s) => s.codec_type === "audio");
  if (!video) {
    throw new AppError(
      "NO_VIDEO",
      "There's no picture in that file",
      "We found audio but no video stream, so there is nothing to clip. Upload a video file with picture.",
      { canUpload: true },
    );
  }
  const duration = Number(data.format?.duration ?? video.duration ?? 0);
  if (!Number.isFinite(duration) || duration <= 0.2) {
    throw new AppError("UNSUPPORTED_MEDIA", "That video is too short to clip", "The file has no readable duration.", {
      canUpload: true,
    });
  }
  return {
    duration,
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    fps: parseFps(video.avg_frame_rate) || parseFps(video.r_frame_rate),
    videoCodec: video.codec_name ?? "",
    audioCodec: audio?.codec_name ?? null,
    pixFmt: video.pix_fmt ?? null,
    formatName: data.format?.format_name ?? "",
    hasAudio: Boolean(audio),
    sizeBytes: Number(data.format?.size ?? 0),
  };
}

export function isBrowserReady(info: MediaInfo): boolean {
  const mp4 = info.formatName.split(",").includes("mp4");
  const audioOk = !info.hasAudio || info.audioCodec === "aac";
  const dimsOk = info.width <= 1920 && info.height <= 1920 && Math.min(info.width, info.height) <= 1080;
  return (
    mp4 &&
    info.videoCodec === "h264" &&
    info.pixFmt === "yuv420p" &&
    audioOk &&
    dimsOk &&
    info.fps > 0 &&
    info.fps <= 60.5
  );
}

export async function normalizeSource(
  input: string,
  output: string,
  info: MediaInfo,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  if (isBrowserReady(info)) return input;
  const args: string[] = ["-y", "-progress", "pipe:1", "-nostats", "-i", input];
  args.push(
    "-vf",
    "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "21",
  );
  if (info.hasAudio) args.push("-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2");
  else args.push("-an");
  args.push("-movflags", "+faststart", output);

  await runFfmpeg(args, {
    onStdoutLine(line) {
      const m = line.match(/^out_time_(?:us|ms)=(\d+)/);
      if (m && onProgress) {
        const seconds = Number(m[1]) / 1_000_000;
        onProgress(Math.max(0, Math.min(1, seconds / Math.max(1, info.duration))));
      }
    },
    timeoutMs: 30 * 60 * 1000,
  });
  const normalized = await probeMedia(output);
  if (normalized.width > 1920 || normalized.height > 1920) {
    throw new Error("Could not normalise this video to a supported size.");
  }
  return output;
}

export async function extractAudio(source: string, outputWav: string): Promise<boolean> {
  try {
    await runFfmpeg(["-y", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", outputWav], {
      timeoutMs: 10 * 60 * 1000,
    });
    return true;
  } catch {
    return false;
  }
}

export async function detectScenes(source: string, timeoutMs = 180_000): Promise<number[]> {
  try {
    const res = await runFfmpeg(
      [
        "-i",
        source,
        "-an",
        "-vf",
        "scale=320:-2,select='gt(scene,0.32)',showinfo",
        "-f",
        "null",
        "-",
      ],
      { timeoutMs },
    );
    const times = new Set<number>();
    const re = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(res.stderr)) !== null) {
      const t = Number(m[1]);
      if (Number.isFinite(t) && t > 0) times.add(Math.round(t * 100) / 100);
    }
    return Array.from(times).sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function makeThumbnail(source: string, output: string, duration: number): Promise<boolean> {
  const at = Math.min(Math.max(0.2, duration * 0.08), 5);
  try {
    await runFfmpeg(["-y", "-ss", at.toFixed(2), "-i", source, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "3", output], {
      timeoutMs: 60_000,
    });
    return true;
  } catch {
    return false;
  }
}
