#!/usr/bin/env python3
"""Build public/demo/demo.mp4: a narrated, slide-based demo video for Snipwave.

Requires piper-tts, Pillow and the en_US-ryan-high voice under .cache/piper/.
The script is deterministic: same script -> same 36 beats -> a ~5 minute video
with a dozen distinct, clip-worthy moments for the signal engine to find.
"""
from __future__ import annotations

import subprocess
import sys
import wave
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "demo"
VOICE = ROOT / ".cache" / "piper" / "en_US-ryan-high.onnx"
FFMPEG = ROOT / "node_modules" / "ffmpeg-static" / "ffmpeg"
OUT = ROOT / "public" / "demo" / "demo.mp4"

FONT_DISPLAY = ROOT / "assets" / "fonts" / "BarlowCondensed-ExtraBold.ttf"
FONT_BODY = ROOT / "assets" / "fonts" / "Archivo-Bold.ttf"
FONT_MONO = Path("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf")

# 12 segments x 3 beats. Every segment is a self-contained ~20-25s moment.
BEATS: list[tuple[str, str]] = [
    # 1 — the mistake
    ("THE ONE MISTAKE", "What is the one mistake that keeps great videos from going viral?"),
    ("TWENTY SECONDS", "Most creators spend twenty seconds warming up before they finally say something worth hearing."),
    ("MAKE THE PROMISE", "The truth is simple: stop warming up, and make your promise in the very first line."),
    # 2 — three numbers
    ("THREE NUMBERS", "Here are three numbers that changed how I edit every single video."),
    ("THE FIRST SECOND", "The first second decides whether half of your viewers stay or leave your channel forever."),
    ("NOTHING ELSE MATTERS", "Lose them there, and nothing else in the video matters, no matter how much you spent on it."),
    # 3 — pacing
    ("WHY SO SLOW?", "Why do most videos feel slow even when the script is actually good?"),
    ("EVERY PAUSE", "Because there is a pause after every sentence, and every pause tells your viewer to leave."),
    ("CUT THE SILENCE", "Cut every silence longer than half a second, and watch your retention curve climb in real time!"),
    # 4 — captions
    ("SOUND OFF", "Nobody tells new creators this, but eighty five percent of people watch with the sound off."),
    ("COMPLETE SILENCE", "That means your brilliant joke or your biggest insight lands in complete silence."),
    ("NOT DECORATION", "Burned in captions with a bold keyword highlighted are not decoration; they are the whole performance."),
    # 5 — hooks
    ("DOUBLE YOUR CLICKS", "What if you could double your clicks without changing the video at all?"),
    ("WRITE THE PROMISE", "Stop writing titles that describe the video, and start writing the promise the viewer gets."),
    ("FORTY VIDEOS", "I tested this on forty videos, and honest, specific promises beat clever wordplay every single time."),
    # 6 — endings
    ("THE BIGGEST MISTAKE", "Here is the biggest editing mistake I see on almost every podcast clip."),
    ("THREE SECONDS LATER", "Creators cut the clip when the speaker stops talking, but the real ending arrives three seconds later."),
    ("LET IT LAND", "Let the reaction land, let the laugh breathe, and then cut. That is how a moment becomes memorable."),
    # 7 — boring topics
    ("BORING TOPICS", "Why does a boring topic sometimes travel across the entire internet?"),
    ("ONE SHARP CONFLICT", "Because the creator found one sharp conflict, and made it obvious before anyone had to think."),
    ("ONE SENTENCE", "Turns out people do not share information; they share feelings they can repeat in one sentence."),
    # 8 — fastest way
    ("THE FASTEST WAY", "What is the fastest way to get better at making videos? I will tell you the answer nobody wants."),
    ("NOT THE CAMERA", "It is not a better camera, a louder intro, or a secret editing trick."),
    ("FIFTY VIDEOS", "It is publishing fifty short videos and actually reading the numbers on every single one."),
    # 9 — bad videos
    ("TEN BAD VIDEOS", "Your first ten videos are going to be bad. Mine were terrible, and that is exactly the point."),
    ("NOBODY WAS WATCHING", "Nobody remembers your early work, because nobody was watching, and that is your unfair advantage."),
    ("BIGGER SWINGS", "Use that quiet room to take bigger swings than the creators who are already famous."),
    # 10 — one idea
    ("ONE RULE", "Here is the rule that took my editing from messy to sharp in one weekend."),
    ("ONE IDEA", "One video, one idea, one feeling. If a scene does not serve that feeling, it does not belong in the cut."),
    ("REMOVE GOOD PARTS", "The best editors are not adding more; they are brave enough to remove the good parts."),
    # 11 — posting
    ("DIE ON DAY ONE", "Why do so many great clips die after their first day online?"),
    ("POSTED ONCE", "Because the creator posted once, hoped for magic, and never gave the clip a second chance."),
    ("FIVE HOOKS", "Write five different hooks for the same clip, test them, and let the audience tell you which one wins."),
    # 12 — challenge
    ("YOUR CHALLENGE", "So here is your challenge for this week, and it takes less than one hour."),
    ("ONE STRONG MINUTE", "Take one long video you already made, find the single strongest minute, and cut three clips from it."),
    ("SHIP THE GOOD ONES", "You do not need more ideas. You need to ship the good ones you already have!"),
]

# bg, text, accent, secondary
PALETTES = [
    ("#12130F", "#F2EFE6", "#D7FF3F", "#FF4E2B"),
    ("#D7FF3F", "#12130F", "#FF4E2B", "#12130F"),
    ("#F2EFE6", "#12130F", "#FF4E2B", "#2F7DF6"),
    ("#FF4E2B", "#12130F", "#D7FF3F", "#12130F"),
    ("#2F7DF6", "#12130F", "#D7FF3F", "#F2EFE6"),
]


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_width: int) -> list[str]:
    words = text.upper().split()
    lines: list[str] = []
    line = ""
    for word in words:
        trial = f"{line} {word}".strip()
        if draw.textlength(trial, font=font) <= max_width or not line:
            line = trial
        else:
            lines.append(line)
            line = word
    if line:
        lines.append(line)
    return lines


def fit_keyword(draw: ImageDraw.ImageDraw, keyword: str, max_width: int, max_height: int):
    for size in range(250, 110, -8):
        font = ImageFont.truetype(str(FONT_DISPLAY), size)
        lines = wrap_text(draw, keyword, font, max_width)
        bbox = draw.multiline_textbbox((0, 0), "\n".join(lines), font=font, spacing=-int(size * 0.08))
        h = bbox[3] - bbox[1]
        if len(lines) <= 3 and h <= max_height:
            return font, lines, h
    font = ImageFont.truetype(str(FONT_DISPLAY), 112)
    lines = wrap_text(draw, keyword, font, max_width)
    bbox = draw.multiline_textbbox((0, 0), "\n".join(lines), font=font, spacing=-8)
    return font, lines, bbox[3] - bbox[1]


def make_slide(index: int, keyword: str, caption: str, out_path: Path) -> None:
    segment = index // 3 + 1
    beat_in_segment = index % 3 + 1
    bg, fg, accent, secondary = (hex_rgb(c) for c in PALETTES[(segment - 1) % len(PALETTES)])
    W, H = 1920, 1080
    img = Image.new("RGB", (W, H), bg)
    draw = ImageDraw.Draw(img)

    ghost_font = ImageFont.truetype(str(FONT_DISPLAY), 560)
    ghost = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(ghost)
    gd.text((W - 70, H + 30), f"{segment:02d}", font=ghost_font, fill=(*secondary, 46), anchor="rs")
    img = Image.alpha_composite(img.convert("RGBA"), ghost).convert("RGB")
    draw = ImageDraw.Draw(img)

    mono = ImageFont.truetype(str(FONT_MONO), 25)
    small = ImageFont.truetype(str(FONT_MONO), 21)
    draw.text((110, 68), "SNIPWAVE / DEMO REEL", font=mono, fill=fg)
    right_label = f"PART {segment:02d}  ·  BEAT {beat_in_segment:02d}"
    draw.text((W - 110, 68), right_label, font=mono, fill=fg, anchor="ra")

    if index % 3 == 0:
        draw.rectangle((110, 112, 430, 121), fill=accent)
    elif index % 3 == 1:
        draw.ellipse((W - 250, 130, W - 90, 290), outline=accent, width=14)
    else:
        for k in range(4):
            draw.rectangle((W - 122 - k * 44, 132, W - 110 - k * 44, 178), fill=accent if k % 2 == 0 else secondary)

    keyword_top = 250
    keyword_height = 430
    kfont, lines, text_h = fit_keyword(draw, keyword, 1500, keyword_height)
    line_step = int(kfont.size * 0.88)
    y = keyword_top + (keyword_height - text_h) // 2 - 20
    draw.rectangle((104, y + 6, 118, y + max(text_h, line_step) - 4), fill=accent)
    for line in lines:
        draw.text((146, y), line, font=kfont, fill=fg)
        y += line_step

    bar_y = 744
    draw.rectangle((110, bar_y, 310, bar_y + 12), fill=accent)

    body = ImageFont.truetype(str(FONT_BODY), 38)
    cap_lines = wrap_text(draw, caption, body, 1500)
    cap_y = bar_y + 44
    for line in cap_lines[:3]:
        draw.text((110, cap_y), line, font=body, fill=fg)
        cap_y += 52

    draw.text((110, H - 70), "A FIVE-MINUTE PLAYBOOK FOR SHORTER, SHARPER VIDEOS", font=small, fill=fg)
    draw.text((W - 110, H - 70), f"{index + 1:02d} / {len(BEATS):02d}", font=small, fill=fg, anchor="ra")

    img.save(out_path, "PNG", optimize=False)


def synth_beats() -> list[Path]:
    wavs: list[Path] = []
    audio_dir = CACHE / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    for i, (_, text) in enumerate(BEATS):
        out = audio_dir / f"{i + 1:02d}.wav"
        wavs.append(out)
        if out.exists() and out.stat().st_size > 20_000:
            continue
        cmd = [
            "piper",
            "-m",
            str(VOICE),
            "-f",
            str(out),
            "--length-scale",
            "1.05",
            "--sentence-silence",
            "0.28",
            "--noise-scale",
            "0.5",
            "--noise-w-scale",
            "0.7",
        ]
        proc = subprocess.run(cmd, input=text, text=True, capture_output=True)
        if proc.returncode != 0 or not out.exists():
            raise RuntimeError(f"piper failed for beat {i + 1}: {proc.stderr[-600:]}")
        print(f"voice {i + 1:02d}/{len(BEATS)}  {out.stat().st_size // 1024} KB", flush=True)
    return wavs


def wav_duration(path: Path) -> float:
    with wave.open(str(path), "rb") as wf:
        return wf.getnframes() / float(wf.getframerate())


def concat_wavs(wavs: list[Path], out_path: Path, gap: float = 0.35) -> tuple[list[float], float]:
    durations: list[float] = []
    params = None
    chunks: list[bytes] = []
    for path in wavs:
        with wave.open(str(path), "rb") as wf:
            p = (wf.getnchannels(), wf.getsampwidth(), wf.getframerate())
            if params is None:
                params = p
            if p != params:
                raise RuntimeError(f"WAV parameter mismatch in {path}: {p} vs {params}")
            frames = wf.readframes(wf.getnframes())
            d = wf.getnframes() / float(wf.getframerate())
        durations.append(d + gap)
        chunks.append(frames)
        silence = b"\x00" * (int(wf.getframerate() * gap) * wf.getnchannels() * wf.getsampwidth())
        chunks.append(silence)
    assert params is not None
    channels, width, rate = params
    with wave.open(str(out_path), "wb") as out:
        out.setnchannels(channels)
        out.setsampwidth(width)
        out.setframerate(rate)
        out.writeframes(b"".join(chunks))
    return durations, sum(durations)


def build() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if not VOICE.exists():
        raise SystemExit(f"Missing voice model: {VOICE}")
    if not FFMPEG.exists():
        raise SystemExit(f"Missing ffmpeg binary: {FFMPEG}")

    slides = CACHE / "slides"
    slides.mkdir(parents=True, exist_ok=True)
    for i, (keyword, caption) in enumerate(BEATS):
        make_slide(i, keyword, caption, slides / f"{i + 1:02d}.png")
    print(f"slides: {len(BEATS)} written", flush=True)

    wavs = synth_beats()
    merged = CACHE / "narration.wav"
    durations, total = concat_wavs(wavs, merged)
    print(f"narration: {total:.1f}s", flush=True)

    list_file = CACHE / "slides.txt"
    lines: list[str] = []
    for i, d in enumerate(durations):
        lines.append(f"file '{slides / f'{i + 1:02d}.png'}'")
        lines.append(f"duration {d:.3f}")
    lines.append(f"file '{slides / f'{len(BEATS):02d}.png'}'")
    list_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    cmd = [
        str(FFMPEG),
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(list_file),
        "-i",
        str(merged),
        "-vf",
        "fps=30,format=yuv420p",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-ar",
        "48000",
        "-ac",
        "2",
        "-t",
        f"{total:.3f}",
        "-movflags",
        "+faststart",
        str(OUT),
    ]
    subprocess.run(cmd, check=True)
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size / (1024 * 1024):.1f} MB)", flush=True)


if __name__ == "__main__":
    try:
        build()
    except Exception as exc:
        print(f"make_demo failed: {exc}", file=sys.stderr)
        raise
