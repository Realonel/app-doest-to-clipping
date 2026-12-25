"use client";

import { ArrowUpRight, Link2, LoaderCircle, Play, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import {
  CAPTION_LANGUAGE_LABELS,
  CAPTION_LANGUAGE_VALUES,
  CLIP_COUNT_CHOICES,
  DEFAULT_JOB_OPTIONS,
  FORMAT_LABELS,
  FORMAT_VALUES,
  TEXT_OVERLAY_LABELS,
  TEXT_OVERLAY_VALUES,
} from "@/lib/options";
import type { JobOptions } from "@/lib/types";
import YoutubeSignIn from "./YoutubeSignIn";

const MAX_UPLOAD_MB = 500;
const ALLOWED_EXT = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpeg", "mpg", "ts"];

interface FormError {
  title: string;
  message: string;
}

type Pending = "link" | "upload" | "demo" | null;

async function readError(res: Response): Promise<FormError> {
  try {
    const data = (await res.json()) as { error?: Partial<FormError> };
    if (data.error?.title) {
      return { title: data.error.title, message: data.error.message || "Please try again." };
    }
  } catch {
    // fall through
  }
  return { title: "Something went wrong", message: "The request didn't go through. Check your connection and try again." };
}

export function LaunchForm({ tone = "light" }: { tone?: "light" | "dark" }) {
  const router = useRouter();
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<FormError | null>(null);
  const [options, setOptions] = useState<JobOptions>(DEFAULT_JOB_OPTIONS);

  function updateOptions(patch: Partial<JobOptions>) {
    setOptions((current) => ({ ...current, ...patch }));
  }

  const goToJob = (id: string) => {
    router.push(`/studio/${id}`);
  };

  async function submitLink(e?: React.SyntheticEvent) {
    e?.preventDefault();
    if (pending) return;
    setError(null);
    const value = url.trim();
    if (!value) {
      setError({ title: "Paste a YouTube link first", message: "Drop in a full video URL, like https://www.youtube.com/watch?v=…" });
      return;
    }
    if (!/youtube\.com|youtu\.be/i.test(value)) {
      setError({
        title: "That isn't a YouTube link",
        message: "Use a youtube.com or youtu.be video link — or upload a video file instead.",
      });
      return;
    }
    setPending("link");
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: value, ...options }),
      });
      if (!res.ok) {
        setError(await readError(res));
        setPending(null);
        return;
      }
      const { id } = (await res.json()) as { id: string };
      goToJob(id);
    } catch {
      setError({ title: "Couldn't reach the studio", message: "Check your connection and try again." });
      setPending(null);
    }
  }

  async function uploadFile(file: File) {
    if (pending) return;
    setError(null);
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      setError({ title: "That file type isn't supported", message: "Upload an MP4, MOV, WebM, MKV, M4V or AVI video." });
      return;
    }
    if (file.size === 0) {
      setError({ title: "That file is empty", message: "Pick a video file that has picture and sound." });
      return;
    }
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setError({ title: `That file is over ${MAX_UPLOAD_MB} MB`, message: "Compress or trim the video, then try uploading again." });
      return;
    }
    setPending("upload");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("captionLanguage", options.captionLanguage);
      body.append("clipCount", String(options.clipCount));
      body.append("format", options.format);
      body.append("textOverlay", options.textOverlay);
      const res = await fetch("/api/jobs", { method: "POST", body });
      if (!res.ok) {
        setError(await readError(res));
        setPending(null);
        return;
      }
      const { id } = (await res.json()) as { id: string };
      goToJob(id);
    } catch {
      setError({ title: "The upload didn't finish", message: "Check your connection and try again, or use a smaller file." });
      setPending(null);
    }
  }

  async function tryDemo() {
    if (pending) return;
    setError(null);
    setPending("demo");
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo: true, ...options }),
      });
      if (!res.ok) {
        setError(await readError(res));
        setPending(null);
        return;
      }
      const { id } = (await res.json()) as { id: string };
      goToJob(id);
    } catch {
      setError({ title: "Couldn't start the demo", message: "Check your connection and try again." });
      setPending(null);
    }
  }

  return (
    <div className={`launch launch--${tone}`}>
      <form className="launch-form" onSubmit={submitLink} noValidate>
        <label htmlFor={inputId} className="sr-only">
          YouTube video link
        </label>
        <div className="launch-field">
          <Link2 size={22} aria-hidden="true" className="launch-icon" />
          <input
            id={inputId}
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://www.youtube.com/watch?v=…"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitLink();
              }
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${inputId}-error` : undefined}
            disabled={pending !== null}
          />
        </div>
        <button type="button" className="btn btn-primary launch-submit" onClick={() => void submitLink()} disabled={pending !== null}>
          {pending === "link" ? (
            <>
              <LoaderCircle className="spin" size={20} aria-hidden="true" /> OPENING STUDIO
            </>
          ) : (
            <>
              CLIP IT <ArrowUpRight size={22} aria-hidden="true" />
            </>
          )}
        </button>
      </form>

      <fieldset className="launch-options" disabled={pending !== null}>
        <legend className="sr-only">Clip settings</legend>
        <div className="launch-option">
          <span className="launch-option-label" id={`${inputId}-caption-label`}>Caption language</span>
          <div className="option-seg" role="radiogroup" aria-labelledby={`${inputId}-caption-label`}>
            {CAPTION_LANGUAGE_VALUES.map((language) => (
              <button
                key={language}
                type="button"
                role="radio"
                aria-checked={options.captionLanguage === language}
                className={options.captionLanguage === language ? "is-active" : ""}
                onClick={() => updateOptions({ captionLanguage: language })}
              >
                {CAPTION_LANGUAGE_LABELS[language]}
              </button>
            ))}
          </div>
        </div>
        <div className="launch-option launch-option--count">
          <label className="launch-option-label" htmlFor={`${inputId}-count`}>Clips</label>
          <select
            id={`${inputId}-count`}
            className="option-select"
            value={options.clipCount}
            onChange={(e) => updateOptions({ clipCount: Number(e.target.value) })}
          >
            {CLIP_COUNT_CHOICES.map((count) => (
              <option key={count} value={count}>
                {count} clips
              </option>
            ))}
          </select>
        </div>
        <div className="launch-option launch-option--format">
          <span className="launch-option-label" id={`${inputId}-format-label`}>Output format</span>
          <div className="option-seg" role="radiogroup" aria-labelledby={`${inputId}-format-label`}>
            {FORMAT_VALUES.map((format) => (
              <button
                key={format}
                type="button"
                role="radio"
                aria-checked={options.format === format}
                className={options.format === format ? "is-active" : ""}
                onClick={() => updateOptions({ format })}
              >
                {FORMAT_LABELS[format]}
              </button>
            ))}
          </div>
        </div>
        <div className="launch-option launch-option--text">
          <span className="launch-option-label" id={`${inputId}-text-label`}>Text on video</span>
          <div className="option-seg" role="radiogroup" aria-labelledby={`${inputId}-text-label`}>
            {TEXT_OVERLAY_VALUES.map((overlay) => (
              <button
                key={overlay}
                type="button"
                role="radio"
                aria-checked={options.textOverlay === overlay}
                className={options.textOverlay === overlay ? "is-active" : ""}
                onClick={() => updateOptions({ textOverlay: overlay })}
              >
                {TEXT_OVERLAY_LABELS[overlay]}
              </button>
            ))}
          </div>
        </div>
      </fieldset>
      <p className="launch-hint">
        {options.format === "vertical"
          ? options.textOverlay === "none"
            ? "Only vertical 9:16 is rendered — clean video with no title, brand mark or captions burned in."
            : "Only vertical 9:16 is rendered. Widescreen uploads auto-frame the speaker instead of adding blurred bars."
          : options.textOverlay === "full" || options.textOverlay === "title"
            ? "Only widescreen 16:9 is rendered, in the studio's side-panel layout."
            : "Only widescreen 16:9 is rendered, full-frame on a blurred backdrop."}
      </p>

      <div className="launch-alt">
        <button type="button" className="btn btn-quiet" onClick={() => fileRef.current?.click()} disabled={pending !== null}>
          {pending === "upload" ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
          {pending === "upload" ? "UPLOADING…" : "UPLOAD A VIDEO"}
        </button>
        <span className="launch-or" aria-hidden="true">
          or
        </span>
        <button type="button" className="btn btn-quiet" onClick={tryDemo} disabled={pending !== null}>
          {pending === "demo" ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
          {pending === "demo" ? "LOADING DEMO…" : "TRY THE 5-MIN DEMO"}
        </button>
        <input
          ref={fileRef}
          type="file"
          aria-label="Upload a video file"
          className="sr-only"
          tabIndex={-1}
          accept="video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.mpeg,.mpg"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void uploadFile(file);
            e.target.value = "";
          }}
        />
      </div>

      {error && (
        <div className="launch-error" id={`${inputId}-error`} role="alert">
          <strong>{error.title}</strong>
          <span>{error.message}</span>
        </div>
      )}

      <YoutubeSignIn defaultOpen />

      <p className="launch-note">
        YouTube watch, youtu.be, Shorts and live links. If YouTube asks this machine to sign in, connect your YouTube
        sign-in above — or the studio hands you a one-tap upload instead.
      </p>
    </div>
  );
}
