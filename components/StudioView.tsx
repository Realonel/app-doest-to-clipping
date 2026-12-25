"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  Captions,
  Check,
  CircleCheck,
  Clock3,
  Download,
  Film,
  Link2,
  LoaderCircle,
  MonitorPlay,
  RotateCcw,
  Scissors,
  Smartphone,
  Sparkles,
  Upload,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import YoutubeSignIn from "./YoutubeSignIn";
import { formatBytes, formatClock, formatDuration } from "@/lib/format";
import {
  CAPTION_LANGUAGE_LABELS,
  FORMAT_LABELS,
  TEXT_OVERLAY_LABELS,
  formatCaptionLanguage,
  jobOptions,
} from "@/lib/options";
import type { Clip, Job, JobError, Variant } from "@/lib/types";
import { Logo } from "./Logo";

type JobView = Job & { queuePosition?: number };

const MAX_UPLOAD_MB = 500;
const ALLOWED_EXT = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "mpeg", "mpg", "ts"];

const FLOW = ["queued", "ingesting", "preparing", "transcribing", "analyzing", "rendering", "done"] as const;

const STEPS = [
  { title: "Reading the source", detail: "Link, upload or demo", Icon: Link2 },
  { title: "Prepping the picture", detail: "Format, length and audio", Icon: Film },
  { title: "Listening for every word", detail: "Local Whisper, captions in your chosen language", Icon: AudioLines },
  { title: "Finding the strongest moments", detail: "Hook · energy · payoff · pacing", Icon: Sparkles },
  { title: "Cutting and captioning", detail: "Your clip count and one output format", Icon: Scissors },
];

const METRICS: { key: "hook" | "energy" | "payoff" | "pacing"; label: string; note: string }[] = [
  { key: "hook", label: "Hook", note: "Opening strength" },
  { key: "energy", label: "Energy", note: "Lift over average" },
  { key: "payoff", label: "Payoff", note: "Landing the point" },
  { key: "pacing", label: "Pacing", note: "Flow and length" },
];

function sourceLabel(job: Job): string {
  if (job.sourceType === "youtube") return "YouTube link";
  if (job.sourceType === "demo") return "Demo video";
  return "Uploaded video";
}

function sourceBadge(job: Job): string {
  if (job.sourceType === "youtube") return "YOUTUBE";
  if (job.sourceType === "demo") return "DEMO";
  return "UPLOAD";
}

async function readApiError(res: Response, fallbackTitle: string): Promise<string> {
  try {
    const data = (await res.json()) as { error?: Partial<JobError> & { error?: string } };
    const err = data.error;
    if (err?.title) return `${err.title}. ${err.message || ""}`.trim();
    if (typeof err === "string") return err;
  } catch {
    // ignore
  }
  return fallbackTitle;
}

function Thumb({ job, className = "" }: { job: Job; className?: string }) {
  const [broken, setBroken] = useState(false);
  const src = job.thumb ? `/api/jobs/${job.id}/thumb` : job.thumbnailUrl;
  if (!src || broken) {
    return (
      <div className={`thumb-fallback ${className}`} aria-hidden="true">
        <Film size={30} />
        <span>{sourceBadge(job)}</span>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className={`thumb-img ${className}`} onError={() => setBroken(true)} />
  );
}

function StudioHeader({ jobId }: { jobId?: string }) {
  return (
    <header className="studio-header">
      <div className="shell studio-header-inner">
        <Logo />
        <div className="studio-header-right">
          {jobId && <span className="studio-jobtag">TABLE / {jobId.slice(-6).toUpperCase()}</span>}
          <Link href="/" className="btn btn-quiet btn-sm">
            <ArrowLeft size={17} aria-hidden="true" /> New video
          </Link>
        </div>
      </div>
    </header>
  );
}

function MissingPanel() {
  return (
    <>
      <StudioHeader />
      <main className="studio-main">
        <div className="shell">
          <div className="missing-panel">
            <span className="missing-code">404</span>
            <p className="eyebrow">EMPTY CUTTING TABLE</p>
            <h1>THIS JOB ISN&apos;T HERE.</h1>
            <p>
              It may have expired, or the link is mistyped. Jobs live on this machine only, so a table started
              somewhere else won&apos;t show up here.
            </p>
            <Link href="/" className="btn btn-primary">
              Start a new clip <ArrowUpRight size={20} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </main>
    </>
  );
}

function ProcessingView({ job }: { job: JobView }) {
  const stageIdx = FLOW.indexOf(job.stage as (typeof FLOW)[number]);
  const activeStep = stageIdx - 1;
  const pct = Math.max(0, Math.min(100, Math.round(job.progress)));
  const labels = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

  return (
    <main className="studio-main">
      <div className="shell">
        <div className="studio-topline">
          <span className="eyebrow">
            CUTTING TABLE / {sourceBadge(job)}
          </span>
          <span className="studio-status">
            <span className="live-dot" aria-hidden="true" />
            {job.stage === "queued" ? "IN THE QUEUE" : "WORKING"}
          </span>
        </div>

        <div className="processing-grid">
          <aside className="source-card">
            <div className="source-card-media">
              <Thumb job={job} />
              {job.duration ? <span className="source-duration">{formatClock(job.duration)}</span> : null}
            </div>
            <div className="source-card-body">
              <p className="mini-label">{sourceLabel(job)}</p>
              <h2>{job.title}</h2>
              {job.author && <p className="source-author">{job.author}</p>}
              <dl className="source-facts">
                {job.duration ? (
                  <div>
                    <dt>Runtime</dt>
                    <dd>{formatClock(job.duration)}</dd>
                  </div>
                ) : null}
                {job.width && job.height ? (
                  <div>
                    <dt>Frame</dt>
                    <dd>
                      {job.width}×{job.height}
                    </dd>
                  </div>
                ) : null}
                {job.language ? (
                  <div>
                    <dt>Speech</dt>
                    <dd>{job.language.toUpperCase()}</dd>
                  </div>
                ) : null}
                <div>
                  <dt>Captions</dt>
                  <dd>{CAPTION_LANGUAGE_LABELS[jobOptions(job).captionLanguage]}</dd>
                </div>
                <div>
                  <dt>On-screen text</dt>
                  <dd>{TEXT_OVERLAY_LABELS[jobOptions(job).textOverlay]}</dd>
                </div>
                <div>
                  <dt>Output</dt>
                  <dd>{jobOptions(job).format === "vertical" ? "9:16 only" : "16:9 only"}</dd>
                </div>
              </dl>
              {job.sourceUrl && (
                <p className="source-url" title={job.sourceUrl}>
                  {job.sourceUrl}
                </p>
              )}
            </div>
          </aside>

          <section className="progress-panel" aria-label="Clipping progress">
            <p className="eyebrow eyebrow--coral">LIVE FROM THE CUTTING TABLE</p>
            <div className="progress-headline">
              <h1>
                {job.stage === "queued"
                  ? "WAITING FOR A FREE TABLE."
                  : job.stage === "rendering"
                    ? "CUTTING THE GOOD PARTS."
                    : "READING THE ROOM."}
              </h1>
              <div className="progress-number" aria-hidden="true">
                {pct}
                <span>%</span>
              </div>
            </div>

            <div
              className="progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label="Clipping progress"
            >
              <span className="progress-fill" style={{ width: `${pct}%` }} />
            </div>

            <div className="progress-live" aria-live="polite">
              <LoaderCircle className="spin" size={19} aria-hidden="true" />
              <span>{job.message}</span>
            </div>

            <ol className="step-list">
              {STEPS.map((step, i) => {
                const state = stageIdx > i + 1 ? "done" : stageIdx === i + 1 ? "active" : "pending";
                const Icon = step.Icon;
                return (
                  <li key={step.title} className={`step step--${state}`}>
                    <span className="step-marker" aria-hidden="true">
                      {state === "done" ? <Check size={17} strokeWidth={3} /> : <Icon size={17} />}
                    </span>
                    <span className="step-text">
                      <strong>{step.title}</strong>
                      <small>{step.detail}</small>
                    </span>
                    <span className="step-state">
                      {state === "done" ? "Done" : state === "active" ? "Now" : "Next"}
                    </span>
                  </li>
                );
              })}
            </ol>

            <div className="film-strip" aria-hidden="true">
              {labels.map((n, i) => (
                <span
                  key={n}
                  className={`film-cell ${activeStep === i ? "film-cell--active" : ""} ${
                    stageIdx > i + 1 || job.stage === "done" ? "film-cell--done" : ""
                  }`}
                >
                  {n}
                </span>
              ))}
            </div>
            <p className="progress-help">
              {job.sourceType === "upload"
                ? "Everything runs on this machine — nothing is uploaded to a third-party service."
                : "A five-minute video usually takes two to four minutes on CPU. You can keep this tab open; the job keeps running."}
            </p>
          </section>
        </div>

        {job.clips.length > 0 && (
          <section className="live-clips" aria-label="Clips finished so far">
            <div className="live-clips-head">
              <p className="eyebrow">COMING OFF THE TABLE</p>
              <span className="mini-label">
                {job.clips.length} rendered
              </span>
            </div>
            <div className="live-clips-grid">
              {job.clips.map((clip) => (
                <div className="live-clip" key={clip.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/jobs/${job.id}/clips/${clip.id}/poster?variant=${jobOptions(job).format}`} alt="" />
                  <span className="live-clip-rank">#{clip.id}</span>
                  <span className="live-clip-score">{clip.score}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

function ErrorView({ job, id, onRetried }: { job: JobView; id: string; onRetried: () => void }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [authConnected, setAuthConnected] = useState(false);
  const err: JobError = job.error ?? {
    code: "PROCESSING_FAILED",
    title: "The cutting table jammed",
    message: "Something went wrong while processing this video.",
  };
  const canUpload = err.canUpload !== false;

  async function uploadReplacement(file: File) {
    if (uploading) return;
    setActionError(null);
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      setActionError("That file type isn't supported. Upload an MP4, MOV, WebM, MKV, M4V or AVI video.");
      return;
    }
    if (file.size === 0) {
      setActionError("That file is empty. Pick a video with picture and sound.");
      return;
    }
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setActionError(`That file is over ${MAX_UPLOAD_MB} MB. Compress or trim it, then try again.`);
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      const options = jobOptions(job);
      body.append("file", file);
      body.append("captionLanguage", options.captionLanguage);
      body.append("clipCount", String(options.clipCount));
      body.append("format", options.format);
      body.append("textOverlay", options.textOverlay);
      const res = await fetch("/api/jobs", { method: "POST", body });
      if (!res.ok) {
        setActionError(await readApiError(res, "The upload didn't go through. Try again."));
        setUploading(false);
        return;
      }
      const { id: newId } = (await res.json()) as { id: string };
      router.push(`/studio/${newId}`);
    } catch {
      setActionError("The upload didn't finish. Check your connection and try again.");
      setUploading(false);
    }
  }

  async function retry() {
    if (retrying) return;
    setActionError(null);
    setRetrying(true);
    try {
      const res = await fetch(`/api/jobs/${id}/retry`, { method: "POST" });
      if (!res.ok) {
        setActionError(await readApiError(res, "Couldn't restart this job. Start a new clip instead."));
        setRetrying(false);
        return;
      }
      onRetried();
    } catch {
      setActionError("Couldn't reach the studio. Check your connection and try again.");
      setRetrying(false);
    }
  }

  return (
    <main className="studio-main">
      <div className="shell">
        <div className="studio-topline">
          <span className="eyebrow">CUTTING TABLE / {sourceBadge(job)}</span>
          <span className="studio-status studio-status--stopped">
            <span className="stop-dot" aria-hidden="true" /> STOPPED
          </span>
        </div>

        <div className="error-card" role="alert">
          <div className="error-mark" aria-hidden="true">
            <AlertTriangle size={34} />
          </div>
          <p className="eyebrow eyebrow--coral">ERROR / {err.code}</p>
          <h1>{err.title}</h1>
          <p className="error-message">{err.message}</p>
          {err.hint && <p className="error-hint">{err.hint}</p>}

          {actionError && (
            <div className="launch-error launch-error--studio" role="alert">
              <strong>That didn&apos;t work</strong>
              <span>{actionError}</span>
            </div>
          )}

          <div className="error-actions">
            {canUpload && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => fileRef.current?.click()}
                disabled={uploading || retrying}
              >
                {uploading ? <LoaderCircle className="spin" size={20} aria-hidden="true" /> : <Upload size={20} aria-hidden="true" />}
                {uploading ? "Uploading video…" : err.code === "YOUTUBE_BLOCKED" ? "Upload the video instead" : "Upload a video file"}
              </button>
            )}
            {(err.canRetry || (err.code === "YOUTUBE_BLOCKED" && authConnected)) && (
              <button type="button" className="btn btn-paper" onClick={retry} disabled={retrying || uploading}>
                {retrying ? <LoaderCircle className="spin" size={19} aria-hidden="true" /> : <RotateCcw size={19} aria-hidden="true" />}
                {retrying ? "Restarting…" : "Try again"}
              </button>
            )}
            <Link href="/" className="btn btn-quiet">
              <ArrowLeft size={18} aria-hidden="true" /> Use a different link
            </Link>
          </div>

          <input
            ref={fileRef}
            type="file"
            className="sr-only"
            tabIndex={-1}
            accept="video/*,.mp4,.mov,.m4v,.webm,.mkv,.avi,.mpeg,.mpg"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void uploadReplacement(file);
              e.target.value = "";
            }}
          />

          {err.code === "YOUTUBE_BLOCKED" && (
            <div className="error-help">
              <strong>Why YouTube links sometimes stop here</strong>
              <p>
                YouTube asks cloud servers to sign in before handing over a video, even when the link works fine
                on your phone. Connect your YouTube sign-in below and press Try again, or upload the same video —
                you get the same ranked clips, caption language and output format you chose.
              </p>
              <YoutubeSignIn defaultOpen onStatusChange={setAuthConnected} />
            </div>
          )}
        </div>

        <div className="error-source">
          <div className="error-source-thumb">
            <Thumb job={job} />
          </div>
          <div>
            <p className="mini-label">{sourceLabel(job)}</p>
            <strong>{job.title}</strong>
            {job.sourceUrl && <span>{job.sourceUrl}</span>}
          </div>
        </div>
      </div>
    </main>
  );
}

function ScoreStamp({ score }: { score: number }) {
  return (
    <div className="score-stamp" aria-label={`Virality score ${score} out of 100`}>
      <span className="score-num">{score}</span>
      <span className="score-den">/100</span>
      <span className="score-label">Virality</span>
    </div>
  );
}

function ClipCard({ job, clip, total, variant }: { job: Job; clip: Clip; total: number; variant: Variant }) {
  const other: Variant = variant === "vertical" ? "wide" : "vertical";
  const label = variant === "vertical" ? "9:16" : "16:9";
  const otherLabel = other === "vertical" ? "9:16" : "16:9";
  const asset = clip[variant];
  const otherAsset = clip[other];
  const videoUrl = `/api/jobs/${job.id}/clips/${clip.id}/video?variant=${variant}`;
  const posterUrl = `/api/jobs/${job.id}/clips/${clip.id}/poster?variant=${variant}`;
  const downloadUrl = `/api/jobs/${job.id}/clips/${clip.id}/download?variant=${variant}`;
  const otherDownloadUrl = `/api/jobs/${job.id}/clips/${clip.id}/download?variant=${other}`;
  const showSummary = Boolean(clip.summary && clip.summary.trim() && clip.summary.trim() !== clip.hook.trim());

  return (
    <li className={`clip-card clip-card--${variant}`}>
      <div className="clip-media">
        <video
          key={`${clip.id}-${variant}`}
          className="clip-video"
          src={videoUrl}
          poster={posterUrl}
          controls
          playsInline
          preload="metadata"
          aria-label={`Clip ${clip.rank} of ${total}: ${clip.hook}`}
        />
        <div className="clip-media-tags" aria-hidden="true">
          <span>{label}</span>
          {asset && <span>{formatBytes(asset.bytes)}</span>}
        </div>
      </div>

      <div className="clip-info">
        <div className="clip-topline">
          <span className="clip-rankline">
            <span className="clip-hash">#</span>
            {clip.id}
            <span className="clip-of"> / {String(total).padStart(2, "0")}</span>
          </span>
          <span className="clip-timing">
            <Clock3 size={15} aria-hidden="true" />
            {formatClock(clip.start)} → {formatClock(clip.end)}
            <i aria-hidden="true" />
            {Math.round(clip.duration)}s
          </span>
        </div>

        <div className="clip-headline">
          <h3>{clip.hook}</h3>
          <ScoreStamp score={clip.score} />
        </div>

        {showSummary && <p className="clip-summary">{clip.summary}</p>}

        {clip.reasons.length > 0 && (
          <div className="clip-reasons">
            <p className="mini-label">Why it made the cut</p>
            <ul>
              {clip.reasons.map((reason) => (
                <li key={reason}>
                  <Zap size={15} aria-hidden="true" />
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="clip-metrics" aria-label="Signal scores">
          {METRICS.map((m) => (
            <div className="metric" key={m.key}>
              <div className="metric-top">
                <span className="metric-label">{m.label}</span>
                <span className="metric-value">{clip.metrics[m.key]}</span>
              </div>
              <div className="metric-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(4, Math.min(100, clip.metrics[m.key]))}%` }} />
              </div>
              <span className="metric-note">{m.note}</span>
            </div>
          ))}
        </div>

        <div className="clip-actions">
          <a className="btn btn-ink btn-sm" href={downloadUrl} download>
            <Download size={18} aria-hidden="true" /> Download MP4 · {label}
          </a>
          {otherAsset && (
            <a className="clip-alt-download" href={otherDownloadUrl} download>
              Get the {otherLabel} version
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

function DoneView({ job }: { job: JobView }) {
  const count = job.clipCount || job.clips.length;
  const processed = job.processingMs ? formatDuration(Math.round(job.processingMs / 1000)) : "—";
  const options = jobOptions(job);
  const variant = options.format;
  const zipHref = `/api/jobs/${job.id}/zip?variant=${variant}`;
  const variantLabel = variant === "vertical" ? "9:16" : "16:9";

  return (
    <main className="studio-main studio-main--results">
      <div className="shell">
        <div className="studio-topline">
          <span className="eyebrow">RESULTS / {sourceBadge(job)}</span>
          <span className="studio-status studio-status--ready">
            <CircleCheck size={16} aria-hidden="true" /> READY TO POST
          </span>
        </div>

        <section className="result-head">
          <div className="result-headline">
            <h1>
              {count} CLIPS.
              <br />
              <mark className="hl">READY TO POST.</mark>
            </h1>
            <p>
              Ranked by virality score, top first. Every cut is a separate, non-overlapping moment{" "}
              {options.textOverlay === "none"
                ? "with nothing burned in — clean video only."
                : options.textOverlay === "captions"
                  ? "with captions burned in and no title or brand mark."
                  : options.textOverlay === "title"
                    ? "with a hook headline on top and no captions."
                    : "with captions burned in and a hook headline on top."}
            </p>
          </div>
          <div className="result-source">
            <div className="result-source-thumb">
              <Thumb job={job} />
            </div>
            <div className="result-source-text">
              <p className="mini-label">{sourceLabel(job)}</p>
              <h2>{job.title}</h2>
              {job.author && <p className="source-author">{job.author}</p>}
              <div className="result-tags">
                {job.duration ? <span>{formatClock(job.duration)} source</span> : null}
                <span>{formatCaptionLanguage(options.captionLanguage)}</span>
                {job.width && job.height ? (
                  <span>
                    {job.width}×{job.height}
                  </span>
                ) : null}
                {job.sourceUrl ? <span>YouTube link</span> : null}
              </div>
            </div>
          </div>
        </section>

        <section className="result-bar" aria-label="Result summary and downloads">
          <dl className="result-stats">
            <div>
              <dt>Clips</dt>
              <dd>{count}</dd>
            </div>
            <div>
              <dt>Clip runtime</dt>
              <dd>{formatDuration(job.totalClipSeconds || 0)}</dd>
            </div>
            <div>
              <dt>Output</dt>
              <dd>{variantLabel} only</dd>
            </div>
            <div>
              <dt>Time on table</dt>
              <dd>{processed}</dd>
            </div>
          </dl>

          <div className="result-controls">
            <span className="result-format">
              {variant === "vertical" ? <Smartphone size={18} aria-hidden="true" /> : <MonitorPlay size={18} aria-hidden="true" />}
              {FORMAT_LABELS[variant]} only
            </span>
            <a className="btn btn-primary" href={zipHref} download>
              <Download size={20} aria-hidden="true" /> Download all {count} · {variantLabel} (.zip)
            </a>
          </div>
        </section>

        {job.warnings && job.warnings.length > 0 && (
          <div className="warning-banner" role="status">
            <AlertTriangle size={20} aria-hidden="true" />
            <div>
              <strong>A note on this run</strong>
              {job.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          </div>
        )}

        <div className="clip-list-head">
          <div>
            <p className="eyebrow">RANKED BY VIRALITY</p>
            <h2>THE CUTTING ORDER</h2>
          </div>
          <p>
            <Captions size={17} aria-hidden="true" />{" "}
            {options.textOverlay === "none"
              ? "No text burned in."
              : options.textOverlay === "captions"
                ? `${formatCaptionLanguage(options.captionLanguage)} only.`
                : options.textOverlay === "title"
                  ? "Hook headline only, no captions."
                  : `${formatCaptionLanguage(options.captionLanguage)}.`}{" "}
            Only {FORMAT_LABELS[variant].toLowerCase()} was rendered — download clips one by one or grab the ZIP.
          </p>
        </div>

        <ol className="clip-list">
          {job.clips.map((clip) => (
            <ClipCard key={`${clip.id}-${variant}`} job={job} clip={clip} total={count} variant={variant} />
          ))}
        </ol>

        <section className="result-footer">
          <div>
            <p className="eyebrow eyebrow--lime">ANOTHER ONE?</p>
            <h2>GOT ANOTHER VIDEO FULL OF GOOD BITS?</h2>
          </div>
          <Link href="/" className="btn btn-primary">
            Clip another video <ArrowUpRight size={21} aria-hidden="true" />
          </Link>
        </section>
      </div>
    </main>
  );
}

export function StudioView({ id, initialJob }: { id: string; initialJob: Job | null }) {
  const [job, setJob] = useState<JobView | null>(initialJob);
  const finished = !job || job.stage === "done" || job.stage === "failed";

  useEffect(() => {
    if (finished) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${id}`, { cache: "no-store" });
        if (res.status === 404) {
          if (!cancelled) setJob(null);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as JobView;
          if (!cancelled) setJob(data);
        }
      } catch {
        // Keep polling; a dropped poll shouldn't end the job.
      }
      if (!cancelled) timer = setTimeout(tick, 850);
    };

    timer = setTimeout(tick, 500);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [id, finished]);

  if (!job) return <MissingPanel />;

  const header = <StudioHeader jobId={job.id} />;

  if (job.stage === "failed") {
    return (
      <>
        {header}
        <ErrorView
          job={job}
          id={id}
          onRetried={() =>
            setJob((prev) =>
              prev
                ? {
                    ...prev,
                    stage: "queued",
                    progress: 0,
                    message: "Back in the queue…",
                    error: undefined,
                    clips: [],
                    clipCount: 0,
                    totalClipSeconds: 0,
                  }
                : prev,
            )
          }
        />
      </>
    );
  }

  if (job.stage === "done" && job.clips.length > 0) {
    return (
      <>
        {header}
        <DoneView job={job} />
      </>
    );
  }

  return (
    <>
      {header}
      <ProcessingView job={job} />
    </>
  );
}
