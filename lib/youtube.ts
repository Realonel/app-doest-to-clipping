import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { AppError } from "./errors";
import { FFPROBE, FFMPEG } from "./ffmpeg";
import { DATA_ROOT } from "./jobs";

export interface ParsedYouTube {
  videoId: string;
  canonicalUrl: string;
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function parseYouTubeUrl(input: string): ParsedYouTube {
  const raw = input.trim();
  if (!raw) {
    throw new AppError("INVALID_URL", "Paste a YouTube link first", "The link field is empty.");
  }

  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new AppError(
      "INVALID_URL",
      "That doesn't look like a link",
      "Paste a full YouTube URL, like https://www.youtube.com/watch?v=…",
    );
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const fullHost = url.hostname.toLowerCase();
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    if (ID_RE.test(id)) return { videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
  }

  if (YOUTUBE_HOSTS.has(fullHost) || YOUTUBE_HOSTS.has(host)) {
    const v = url.searchParams.get("v");
    if (v && ID_RE.test(v)) return { videoId: v, canonicalUrl: `https://www.youtube.com/watch?v=${v}` };

    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length >= 2 && ["shorts", "live", "embed", "v"].includes(parts[0])) {
      const id = parts[1];
      if (ID_RE.test(id)) return { videoId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}` };
    }
  }

  throw new AppError(
    "INVALID_URL",
    "That isn't a YouTube video link",
    "Snipwave takes links to individual YouTube videos: youtube.com/watch?v=…, youtu.be/…, or a Shorts link.",
    { hint: "Playlists, channels and other sites aren't supported. You can still upload a video file instead.", canUpload: true },
  );
}

export function looksLikeUrl(input: string): boolean {
  const raw = input.trim().toLowerCase();
  return raw.includes("youtube.com") || raw.includes("youtu.be");
}

let cachedFfmpegDir: string | null = null;

export function ytDlpFfmpegDir(): string {
  if (cachedFfmpegDir) return cachedFfmpegDir;
  if (!path.isAbsolute(FFMPEG)) {
    cachedFfmpegDir = FFMPEG;
    return cachedFfmpegDir;
  }
  try {
    const dir = path.join(DATA_ROOT, "bin");
    mkdirSync(dir, { recursive: true });
    for (const [name, target] of [["ffmpeg", FFMPEG], ["ffprobe", FFPROBE]] as const) {
      const link = path.join(dir, name);
      if (target && path.isAbsolute(target) && !existsSync(link)) {
        try {
          symlinkSync(target, link);
        } catch {
          // Another request may have created the link first.
        }
      }
    }
    cachedFfmpegDir = existsSync(path.join(dir, "ffmpeg")) ? dir : FFMPEG;
  } catch {
    cachedFfmpegDir = FFMPEG;
  }
  return cachedFfmpegDir;
}

export function ytDlpArgs(parsed: ParsedYouTube, extra: string[]): string[] {
  const args = [
    "-m",
    "yt_dlp",
    "--no-playlist",
    "--no-warnings",
    "--newline",
    "--no-progress",
    "--ffmpeg-location",
    ytDlpFfmpegDir(),
    ...extra,
  ];
  const cookies = process.env.YTDLP_COOKIES_FILE;
  if (cookies) args.push("--cookies", cookies);
  args.push(parsed.canonicalUrl);
  return args;
}

export function youtubeFailure(hay: string, detail: string): AppError {
  const text = hay.toLowerCase();
  if (
    text.includes("sign in to confirm") ||
    text.includes("not a bot") ||
    text.includes("cookies") ||
    text.includes("confirm your age")
  ) {
    return new AppError(
      "YOUTUBE_BLOCKED",
      "YouTube won't hand this server the video",
      "YouTube asked this machine to sign in before sharing the video. That's a YouTube restriction on cloud servers, not a problem with your link. Upload the video file instead and Snipwave will cut it exactly the same way.",
      {
        hint: "The link path works unchanged on a home computer or a server with YTDLP_COOKIES_FILE set.",
        canUpload: true,
        canRetry: false,
      },
    );
  }
  if (
    text.includes("video unavailable") ||
    text.includes("private video") ||
    text.includes("this video is not available") ||
    text.includes("members-only") ||
    text.includes("requested format is not available")
  ) {
    return new AppError(
      "YOUTUBE_UNAVAILABLE",
      "That video isn't available to download",
      "It may be private, age-restricted, region-locked or removed. Check the link in a browser, or upload the video file instead.",
      { canUpload: true, canRetry: false },
    );
  }
  return new AppError(
    "DOWNLOAD_FAILED",
    "YouTube didn't return the video",
    "The download didn't finish. This is often temporary — try again, or upload the video file instead.",
    { hint: detail.slice(0, 260) || "yt-dlp failed", canRetry: true, canUpload: true },
  );
}

export async function fetchYouTubeMeta(videoId: string): Promise<{ title?: string; author?: string; thumbnailUrl?: string }> {
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  const meta: { title?: string; author?: string; thumbnailUrl?: string } = {
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonical)}&format=json`,
      { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } },
    );
    if (res.ok) {
      const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
      if (data.title) meta.title = data.title;
      if (data.author_name) meta.author = data.author_name;
      if (data.thumbnail_url) meta.thumbnailUrl = data.thumbnail_url;
    }
  } catch {
    // Metadata is a nicety; the download step still gets a chance.
  }
  return meta;
}
