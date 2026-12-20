# Snipwave — one link, ten clips

## Goal and users
Snipwave is a one-click clipping studio for creators, podcasters and social media editors who have a long YouTube video and need short-form posts fast. They paste one link; the app finds the strongest moments and returns about 10 ranked clips, each as a vertical 9:16 captioned MP4 and a widescreen 16:9 captioned MP4. "Working" means a real video goes in, 10 clips come out, previews play, and every clip downloads in both formats.

## Scope
In scope for Phase 1:
- One-link YouTube ingest (watch, youtu.be, Shorts, live, embed URLs) with metadata lookup.
- Upload fallback (MP4/MOV/WebM/MKV/M4V, up to 500 MB) and one bundled demo video.
- Local faster-whisper transcription with word timings, audio-energy analysis and scene-cut hints.
- A built-in, explainable virality signal engine (hook, energy, payoff, pacing) that selects about 10 diverse, non-overlapping clips.
- FFmpeg rendering of every clip in 9:16 (burned captions) and 16:9 (burned captions), plus posters.
- A studio page with live progress, error recovery, video previews, single downloads and a "download all" ZIP.

Out of scope for now: accounts, cloud storage, payments, auto-posting to social networks, browser extension, multi-language caption translation, AI-key-based reranking (Phase 2), speaker-aware reframing and team workspaces (Phase 2–3).

## Architecture
- **Next.js 16 (App Router) + React 19 + TypeScript**: one codebase for the landing page, studio page and API routes. Plain global CSS with design tokens keeps the look deliberate and dependency-light.
- **Static FFmpeg/FFprobe via npm** (`ffmpeg-static`, `ffprobe-static`): the machine has no system ffmpeg or sudo. FFmpeg normalises the source, analyses loudness/scenes, and renders clips.
- **Python worker** (`worker/analyze.py`, `worker/select_clips.py`): faster-whisper (CPU, int8, word timestamps, VAD) plus NumPy audio features; selection is pure Python and unit-tested.
- **yt-dlp** (Python): YouTube download attempt. If YouTube's bot check refuses this server, the job fails with code `YOUTUBE_BLOCKED` and the studio offers one-tap upload. `YTDLP_COOKIES_FILE` can point to a cookies file on a server that is allowed to use one.
- **Job storage**: `.data/jobs/<id>/` holds `job.json`, `source.mp4`, `analysis.json`, `clips.json`, clip MP4s and posters. Jobs run in an in-process queue (one at a time) and the UI polls the job endpoint.
- **Data flow**: link/upload → `POST /api/jobs` → ingest & normalise → transcribe + audio signals → scene hints → select clips → render vertical + wide + poster → `done`. `GET /api/jobs/<id>` drives the UI; clip files stream with Range support; `GET /api/jobs/<id>/zip?variant=` bundles downloads.
- **Key routes**: `/` landing + launch form; `/studio/[id]` progress and results; `/api/jobs`, `/api/jobs/[id]`, `/api/jobs/[id]/clips/[clipId]/[action]`, `/api/jobs/[id]/zip`, `/api/demo`.
- **Secrets**: none required for Phase 1. Optional `YTDLP_COOKIES_FILE`, `WHISPER_MODEL` (default `base`), `MAX_UPLOAD_MB` (default 500), `MAX_DURATION_MINUTES` (default 45) come from env/Vault when present.
- **Hosting**: runs on the workspace machine; preview is served from the built Next app. Heavy media work stays local, so no clip bytes leave the machine.

## Risks and assumptions
- **YouTube blocks cloud IPs.** Confirmed on this machine: metadata works, media/transcripts get "Sign in to confirm you're not a bot". The upload fallback is therefore a first-class path, not an afterthought. Direct-link ingest will start working unchanged on a residential/self-hosted machine or with valid cookies.
- **CPU-only transcription and rendering are the slow parts.** Default model is `base` int8 with VAD and greedy decoding; videos are capped at 45 minutes / 500 MB. A 10-minute video should finish in a few minutes; progress is shown per stage.
- **No speech in a video** (music, silent film): selection falls back to audio-energy peaks and scene cuts, with honest reasons like "Loudest stretch in the video".
- **Frame quality on vertical crops**: talking-head/square sources are centre-cropped to fill; wide sources use a branded stacked layout (blurred backdrop + full-width foreground) so faces and context are not lost.
- **Local-only storage**: jobs live in `.data/` on this machine; clearing that folder removes results. No cross-device sync is implied.

## Phases

## Phase 1: One-link clipper, end to end
Goal: paste a link, get about 10 ranked, captioned clips in both formats, with upload fallback and a polished studio UI.
- [ ] Write PLAN.md and scaffold Next.js app with the Snipwave design system and real copy.
- [ ] Build YouTube-link ingest with clear failure codes and video-upload fallback, with live progress.
- [ ] Build the built-in signal engine that selects about 10 ranked clips with hooks and reasons.
- [ ] Render every clip twice: vertical 9:16 with burned-in captions and widescreen 16:9 with captions.
- [ ] Build the one-click studio UI with progress, previews, downloads, empty and error states.
- [ ] Verify a real end-to-end run, build and tests, and desktop/mobile browser checks.

Acceptance: opening the preview, pasting a YouTube link (or uploading a video / trying the demo) produces a ranked set of about 10 clips; each preview plays, each vertical and widescreen MP4 downloads, and a blocked YouTube link offers a working upload path.

## Phase 2: Smarter cuts and a personal library
Goal: make selection and framing noticeably better for repeat users.
- [ ] Optional AI reranking with a user-supplied model API key, layered on the built-in scores.
- [ ] Speaker-aware vertical reframing and editable caption styling.
- [ ] Persistent recent-jobs library with delete and re-run, plus configurable clip length/count.
- [ ] Caption/hashtag pack per clip and SRT export.

Acceptance: a returning user can reopen recent jobs, tune count/length/style, and export caption packs without re-uploading.

## Phase 3: Publishing and teams
Goal: go from clip to published post without leaving the app.
- [ ] Connect social accounts and schedule posts per clip.
- [ ] Shared workspaces, review states and approval before publishing.
- [ ] Usage dashboard (jobs, minutes processed, exports).

Acceptance: an editor can schedule an approved clip to a connected channel and see its status.
