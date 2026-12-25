import { existsSync, mkdirSync, promises as fsp, readFileSync, statSync, symlinkSync } from "node:fs";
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

export const COOKIES_FILE = path.join(DATA_ROOT, "yt-cookies.txt");
const BROWSER_FILE = path.join(DATA_ROOT, "yt-browser.txt");

export const COOKIE_BROWSERS = ["chrome", "edge", "firefox", "brave", "chromium", "safari"] as const;
export type CookieBrowser = (typeof COOKIE_BROWSERS)[number];

export interface ParsedCookies {
  count: number;
  youtube: number;
}

export function parseCookiesText(text: string): ParsedCookies {
  let count = 0;
  let youtube = 0;
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#HttpOnly_")) line = line.slice("#HttpOnly_".length);
    else if (line.startsWith("#")) continue;
    const cols = line.split("\t");
    if (cols.length < 7) continue;
    const domain = cols[0].toLowerCase();
    if (!domain || !cols[5]) continue;
    count += 1;
    if (domain.includes("youtube.com")) youtube += 1;
  }
  return { count, youtube };
}

export function validateCookiesText(text: string): ParsedCookies {
  const parsed = parseCookiesText(text);
  if (parsed.count === 0) {
    throw new AppError(
      "INVALID_COOKIES",
      "That isn't a cookies.txt file",
      "Export YouTube cookies in Netscape cookies.txt format (each cookie line has 7 tab-separated fields), then upload it again.",
    );
  }
  if (parsed.youtube === 0) {
    throw new AppError(
      "INVALID_COOKIES",
      "No YouTube cookies in that file",
      "The file has cookies, but none for youtube.com. Sign in at youtube.com in that browser and export the cookies again.",
    );
  }
  return parsed;
}

export function isCookieBrowser(value: string): value is CookieBrowser {
  return (COOKIE_BROWSERS as readonly string[]).includes(value);
}

function envCookiesFile(): string | null {
  const value = (process.env.YTDLP_COOKIES_FILE || "").trim();
  return value ? value : null;
}

function browserChoice(): string | null {
  const fromEnv = (process.env.YTDLP_COOKIES_FROM_BROWSER || "").trim();
  if (fromEnv) return fromEnv;
  try {
    const value = readFileSync(BROWSER_FILE, "utf8").trim();
    const base = value.split(":")[0].toLowerCase();
    if (isCookieBrowser(base)) return value;
  } catch {
    // No saved browser choice.
  }
  return null;
}

export function youtubeAuthArgs(): string[] {
  const envFile = envCookiesFile();
  if (envFile) return ["--cookies", envFile];
  if (existsSync(COOKIES_FILE)) return ["--cookies", COOKIES_FILE];
  const browser = browserChoice();
  if (browser) return ["--cookies-from-browser", browser];
  return [];
}

export interface YoutubeAuthStatus {
  connected: boolean;
  source: "env" | "file" | "browser" | null;
  browser: string | null;
  cookieCount: number;
  youtubeCookies: number;
  updatedAt: string | null;
}

function fileStatus(file: string, source: "env" | "file"): YoutubeAuthStatus | null {
  try {
    const stat = statSync(file);
    const parsed = parseCookiesText(readFileSync(file, "utf8"));
    if (parsed.count === 0 || parsed.youtube === 0) return null;
    return {
      connected: true,
      source,
      browser: null,
      cookieCount: parsed.count,
      youtubeCookies: parsed.youtube,
      updatedAt: stat.mtime.toISOString(),
    };
  } catch {
    return null;
  }
}

export function youtubeAuthStatus(): YoutubeAuthStatus {
  const envFile = envCookiesFile();
  if (envFile) {
    const status = fileStatus(envFile, "env");
    if (status) return status;
  }
  if (!envFile) {
    const uploaded = fileStatus(COOKIES_FILE, "file");
    if (uploaded) return uploaded;
  }
  if (!envFile) {
    const browser = browserChoice();
    if (browser) {
      return {
        connected: true,
        source: "browser",
        browser,
        cookieCount: 0,
        youtubeCookies: 0,
        updatedAt: null,
      };
    }
  }
  return { connected: false, source: null, browser: null, cookieCount: 0, youtubeCookies: 0, updatedAt: null };
}

export async function saveCookiesFile(text: string): Promise<void> {
  await fsp.mkdir(DATA_ROOT, { recursive: true });
  await fsp.writeFile(COOKIES_FILE, text, { encoding: "utf8", mode: 0o600 });
  await fsp.rm(BROWSER_FILE, { force: true });
}

export async function saveBrowserSignIn(browser: CookieBrowser): Promise<void> {
  await fsp.mkdir(DATA_ROOT, { recursive: true });
  await fsp.writeFile(BROWSER_FILE, browser, { encoding: "utf8", mode: 0o600 });
  await fsp.rm(COOKIES_FILE, { force: true });
}

export async function clearYoutubeAuth(): Promise<void> {
  await fsp.rm(COOKIES_FILE, { force: true });
  await fsp.rm(BROWSER_FILE, { force: true });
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
    ...youtubeAuthArgs(),
  ];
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
      "YouTube asked this machine to sign in",
      "YouTube wants a signed-in session before it hands over this video. Add your YouTube sign-in (your browser on this PC, or a cookies.txt file) and press Try again — or upload the video file instead and Snipwave will cut it exactly the same way.",
      {
        hint: "Open YouTube sign-in below to connect a session, then retry the same link.",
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
