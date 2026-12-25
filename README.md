# Snipwave

Paste one YouTube link (or upload a video) and get 2–15 captioned short clips, ranked by how likely they are to go viral, ready in 9:16 vertical and 16:9 widescreen.

Works on Windows, macOS and Linux. Runs locally in your browser, and your phone on the same Wi-Fi can use it too.

## What it does

- **One link, many clips** — paste a YouTube URL or upload MP4/MOV/WebM/MKV/M4V (up to 500 MB).
- **Choose your clips** — 2 to 15 clips, captions in English, Hindi or Hinglish, vertical 9:16 or wide 16:9.
- **Text on video** — Title + captions, Captions only, Title only, or No text for a clean frame.
- **Smart vertical reframing** — a landscape source is cropped to 9:16 by following the speaker/action instead of a fixed centre crop.
- **Long videos** — anything over 45 minutes (including 5–6 hour gaming streams) uses a fast path: it reads captions and a small audio track for the whole video, picks the best moments, then downloads and renders only those windows in parallel.
- **Download** individual clips or everything as a ZIP.

## Requirements

- **Node.js 20 or newer** — https://nodejs.org
- **Python 3.10 or newer** — https://www.python.org/downloads/ (on Windows tick "Add python.exe to PATH")
- Internet connection (the first run downloads Node packages and Python packages)

FFmpeg and ffprobe come bundled through npm — no separate install needed.

## Setup (one command)

```bash
npm install
npm run setup
```

`npm run setup` creates a private Python environment in `.venv`, installs `yt-dlp`, `faster-whisper` and `numpy`, and writes `.env.local` so the app uses it. It is safe to run again.

## Run

```bash
npm run start:local
```

Open **http://localhost:3000** on your computer. The command builds the app the first time, then serves it on port 3000.

To open it from your phone on the same Wi-Fi, use `http://<your-computer-ip>:3000`. (On Windows allow Node through the firewall if asked.)

For development with hot reload: `npm run dev`.

## Host it online (Render)

The repo includes a `Dockerfile` and `render.yaml` for a Docker web service with a persistent 10 GB disk at `/app/data` (jobs, rendered clips and the Whisper model survive restarts).

1. Push this repo to GitHub.
2. On https://render.com: **New → Blueprint**, pick the repo. Render reads `render.yaml`.
3. Confirm the plan (Starter, paid, needed for the persistent disk) and deploy. When it finishes, Render gives you a public `https://…onrender.com` URL — open it in Chrome on Android/tablet and choose **Install app** / **Add to Home screen**.

Notes:
- Rendering jobs, Python and FFmpeg need a full container; Vercel-style serverless hosts will not run them.
- On any cloud host YouTube usually blocks the datacenter IP, so pasted YouTube links may fail there. Uploading a video from the device works. To use cookies, mount them at `/app/data/yt-cookies.txt` and add `YTDLP_COOKIES_FILE=/app/data/yt-cookies.txt` as an environment variable.
- For a free test instance, change `plan: starter` to `plan: free` and remove the `disk:` block — jobs and models are lost whenever the instance restarts, and free instances sleep after inactivity.

## Why a YouTube link may fail on a cloud server

YouTube blocks most datacenter/cloud IPs with "Sign in to confirm you're not a bot". On a home PC or home connection this usually does not happen, and pasting links works normally.

If YouTube still asks your machine to sign in, use the **YouTube sign-in** panel on the launch page (or on the failed job's page):

- **On your own PC:** sign in to YouTube in Chrome/Edge/Firefox/Safari, open the panel, pick that browser and tap **Use my browser**. Then tap **Try again** on the job.
- **On a server:** export your YouTube cookies as a Netscape-format `cookies.txt` from a signed-in browser (any "export cookies" extension does this), open the panel and tap **Upload cookies.txt**. It is saved to `.data/yt-cookies.txt` with owner-only permissions.

You can also set `YTDLP_COOKIES_FROM_BROWSER=chrome` or `YTDLP_COOKIES_FILE=.data/yt-cookies.txt` in `.env.local` instead of using the panel. Cookies expire, so you may need to refresh them occasionally. Never commit or share your cookies file. Uploading the video file always works, even without cookies.

## Configuration

All settings are optional and live in `.env.local` (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `SNIPWAVE_PYTHON` | `python3` | Python with `worker/requirements.txt` installed (written by `npm run setup`) |
| `YTDLP_COOKIES_FILE` | — | Cookies file for YouTube sign-in (overrides the in-app upload) |
| `YTDLP_COOKIES_FROM_BROWSER` | — | Browser with a signed-in YouTube session, e.g. `chrome` (overrides the in-app browser pick) |
| `WHISPER_MODEL` | `base` | `tiny`, `base`, `small`, `medium`, `large-v3` |
| `MAX_DURATION_MINUTES` | `45` | Videos longer than this use the long-video path |
| `MAX_UPLOAD_MB` | `500` | Upload size limit |
| `SNIPWAVE_DATA_DIR` | `.data` | Where jobs and clips are stored |
| `PORT` | `3000` | Port for `npm run start:local` |

## How it works

- **Next.js 16** app (`app/`, `components/`) and a background job pipeline (`lib/`).
- **yt-dlp** fetches video, captions and audio from YouTube; **faster-whisper** transcribes audio locally; **FFmpeg** cuts, reframes and captions clips; small Python workers in `worker/` handle selection, caption text and smart crop.
- Jobs and rendered clips are stored under `.data/` on your machine — nothing is uploaded to a third-party service.

## Development checks

```bash
python3 -m pytest -q tests   # selector and API tests
npx tsc --noEmit             # type check
npm run build                # production build
```

The tests expect `python3` to have `pytest` and `yt-dlp` available (or use `.venv/bin/python -m pytest -q tests` after setup).

## License

MIT — see `LICENSE`.
