#!/usr/bin/env python3
"""Build a focus-following 9:16 crop path for a landscape video clip.

Samples small frames, scores skin-tone and motion saliency, then places the crop
window over the strongest active region with temporal smoothing and a centre prior.
The output is an ffmpeg crop x-expression; no extra Python packages are required.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys

import numpy as np

SAMPLE_WIDTH = 160
SAMPLE_FPS = 4.0


def _read_frames(ffmpeg: str, source: str, start: float, duration: float, width: int, height: int):
    cmd = [
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{max(0.0, start):.3f}",
        "-t",
        f"{max(0.1, duration):.3f}",
        "-i",
        source,
        "-an",
        "-sn",
        "-vf",
        f"fps={SAMPLE_FPS},scale={width}:{height}:flags=area",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-",
    ]
    size = width * height * 3
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        while True:
            chunk = proc.stdout.read(size)
            if len(chunk) < size:
                break
            yield np.frombuffer(chunk, dtype=np.uint8).reshape(height, width, 3)
    finally:
        if proc.stdout:
            proc.stdout.close()
        proc.wait(timeout=15)


def _focus_centres(frames, width: int, height: int, crop_fraction: float) -> list[float]:
    prior = 0.5
    current = prior
    centres: list[float] = []
    previous = None
    window = max(5, min(width - 1, int(round(width * crop_fraction))))
    y0 = max(0, int(height * 0.03))
    y1 = max(y0 + 4, int(height * 0.84))
    smooth_kernel = np.ones(9, dtype=np.float32) / 9.0
    window_kernel = np.ones(window, dtype=np.float32)
    centre_grid = (np.arange(width - window + 1, dtype=np.float32) + window / 2.0) / width
    prior_penalty = 0.08 * np.abs(centre_grid - prior)

    for frame in frames:
        rgb = frame.astype(np.float32)
        r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        cb = -0.168736 * r - 0.331264 * g + 0.5 * b + 128.0
        cr = 0.5 * r - 0.418688 * g - 0.081312 * b + 128.0
        skin = ((cr > 133.0) & (cr < 180.0) & (cb > 77.0) & (cb < 135.0) & (luma > 35.0)).astype(np.float32)

        if previous is None:
            motion = np.zeros_like(skin)
        else:
            diff = np.abs(luma - previous) / 255.0
            motion = np.clip((diff - 0.035) * 4.0, 0.0, 1.0)
        previous = luma

        focus = 0.9 * skin + 1.5 * motion
        band = focus[y0:y1, :]
        energy = float(band.mean())
        if energy < 0.003:
            target = prior
        else:
            columns = band.sum(axis=0).astype(np.float32)
            columns = np.convolve(columns, smooth_kernel, mode="same")
            scores = np.convolve(columns, window_kernel, mode="valid")
            scores = scores / max(1.0, float(scores.max()))
            scores = scores - prior_penalty
            target = float(centre_grid[int(np.argmax(scores))])
        current = 0.68 * current + 0.32 * target
        centres.append(float(min(1.0, max(0.0, current))))
    return centres


def _sample_keypoints(centres: list[float], duration: float) -> list[tuple[float, float]]:
    if not centres:
        return [(0.0, 0.5), (round(duration, 3), 0.5)]
    interval = max(0.5, duration / 60.0)
    count = max(1, int(math.ceil(duration / interval)))
    keypoints: list[tuple[float, float]] = []
    per_step = max(1.0, SAMPLE_FPS * interval)
    for index in range(count + 1):
        t = min(duration, index * interval)
        frame_index = min(len(centres) - 1, int(round(t * SAMPLE_FPS)))
        lo = max(0, int(math.floor(frame_index - per_step * 0.35)))
        hi = min(len(centres), int(math.ceil(frame_index + per_step * 0.35)) + 1)
        value = float(np.mean(centres[lo:hi])) if hi > lo else centres[frame_index]
        keypoints.append((round(t, 3), round(value, 4)))
    # Guarantee the final key sits exactly at the clip end.
    keypoints[-1] = (round(duration, 3), keypoints[-1][1])
    return keypoints


def _x_expression(max_x: float, keypoints: list[tuple[float, float]]) -> str:
    xs = [round(min(max_x, max(0.0, centre * max_x)), 2) for _, centre in keypoints]
    times = [t for t, _ in keypoints]
    if len(xs) <= 1 or times[-1] <= 0:
        return f"{xs[0]:.2f}"
    expr = f"{xs[-1]:.2f}"
    for index in range(len(xs) - 2, -1, -1):
        span = max(0.001, times[index + 1] - times[index])
        segment = (
            f"lerp({xs[index]:.2f},{xs[index + 1]:.2f},"
            f"clip((t-{times[index]:.3f})/{span:.3f},0,1))"
        )
        expr = f"if(lt(t,{times[index + 1]:.3f}),{segment},{expr})"
    return expr


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--input", required=True)
    parser.add_argument("--start", type=float, required=True)
    parser.add_argument("--duration", type=float, required=True)
    parser.add_argument("--width", type=int, required=True)
    parser.add_argument("--height", type=int, required=True)
    args = parser.parse_args()

    src_w, src_h = max(1, args.width), max(1, args.height)
    crop_w = int(src_h * 9 / 16) // 2 * 2
    crop_w = min(src_w, max(2, crop_w))
    max_x = max(0.0, float(src_w - crop_w))
    duration = max(0.2, args.duration)
    if max_x < 2.0:
        print(json.dumps({"mode": "static", "cropW": src_w, "cropH": src_h, "xExpr": "0", "keypoints": []}))
        return 0

    sample_h = max(32, int(round(SAMPLE_WIDTH * src_h / src_w)))
    frames = _read_frames(args.ffmpeg, args.input, args.start, duration, SAMPLE_WIDTH, sample_h)
    centres = _focus_centres(frames, SAMPLE_WIDTH, sample_h, crop_w / src_w)
    keypoints = _sample_keypoints(centres, duration)
    movement = max(c for _, c in keypoints) - min(c for _, c in keypoints)
    print(
        json.dumps(
            {
                "mode": "focus",
                "cropW": crop_w,
                "cropH": src_h,
                "xExpr": _x_expression(max_x, keypoints),
                "movement": round(movement, 3),
                "keypoints": [[t, c] for t, c in keypoints],
            }
        )
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:  # pragma: no cover - fallback is handled by the caller
        print(json.dumps({"error": str(exc)}))
        sys.exit(1)
