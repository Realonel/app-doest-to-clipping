"""Tests for Snipwave's built-in signal engine (worker/select_clips.py)."""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "worker"))

import select_clips as sc  # noqa: E402


def make_segment(text: str, start: float, end: float) -> dict:
    tokens = text.split()
    span = end - start
    weights = [max(1, len(t)) for t in tokens]
    total = sum(weights)
    words = []
    cursor = start
    for token, weight in zip(tokens, weights):
        d = span * weight / total
        words.append({"start": round(cursor, 3), "end": round(cursor + d, 3), "word": " " + token})
        cursor += d
    return {"start": start, "end": end, "text": text, "words": words}


def make_transcript(sentences: list[str], words_per_second: float = 2.7, gap: float = 0.55) -> tuple[list[dict], float]:
    segments = []
    t = 0.0
    for text in sentences:
        dur = max(1.2, len(text.split()) / words_per_second)
        segments.append(make_segment(text, round(t, 3), round(t + dur, 3)))
        t += dur + gap
    return segments, t


STRONG = [
    "What is the one mistake that keeps your videos from going viral?",
    "Most creators bury the hook behind a long intro, but the fix takes ten seconds.",
    "The truth is simple: stop warming up and make your promise in the first line.",
]
WEAK = [
    "So then I went to the kitchen and I made a cup of coffee.",
    "And after that I sat down and looked at my phone for a little while.",
    "It was a pretty normal morning and nothing really happened after that.",
]


def test_long_video_returns_ten_ranked_non_overlapping_clips():
    sentences = []
    for i in range(22):
        sentences.extend(STRONG if i % 4 == 0 else WEAK)
    segments, duration = make_transcript(sentences)
    assert duration > 280

    clips, signals = sc.select_clips(segments, sc.Energy(), [], duration)

    assert len(clips) == 10
    assert signals["sentenceCount"] == len(sentences)
    assert signals["noSpeech"] is False

    scores = [c["score"] for c in clips]
    assert scores == sorted(scores, reverse=True)
    by_time = sorted(clips, key=lambda c: c["start"])
    for a, b in zip(by_time, by_time[1:]):
        assert a["end"] + 0.5 <= b["start"], (a, b)

    for clip in clips:
        assert clip["hasSpeech"] is True
        assert clip["hook"] and not clip["hook"].endswith(",")
        assert clip["reasons"], "every clip must explain itself"
        assert 1 <= len(clip["reasons"]) <= 4
        assert 50 <= clip["score"] <= 98
        for key in ("hook", "energy", "payoff", "pacing"):
            assert 0 <= clip["metrics"][key] <= 100
        assert 6.0 <= clip["end"] - clip["start"] <= 50.0
        assert clip["transcript"]


def test_strong_hook_beats_filler():
    sentences = STRONG + WEAK + WEAK
    segments, duration = make_transcript(sentences)
    clips, _ = sc.select_clips(segments, sc.Energy(), [], duration, count_override=2)

    top = clips[0]
    assert top["start"] < 1.0, "the opening strong paragraph should be cut as one clip"
    assert "?" in top["hook"]
    assert any("question" in r.lower() for r in top["reasons"])
    assert top["score"] > clips[-1]["score"]


def test_audio_energy_lifts_clip_score_and_reasons():
    sentences = WEAK + WEAK + WEAK + WEAK
    segments, duration = make_transcript(sentences)
    loud_seg = segments[4]
    loud_text = "This is the loudest part of the whole video!"
    segments[4] = make_segment(loud_text, loud_seg["start"], loud_seg["end"])
    loud_at = (loud_seg["start"] + loud_seg["end"]) / 2.0
    # Build RMS with a clear loud stretch over sentence 4.
    hop = 0.25
    total = int(duration / hop) + 4
    rms = np.full(total, 0.05, dtype=np.float32)
    quiet_energy = sc.Energy(rms, hop)
    loud = rms.copy()
    loud[int(loud_seg["start"] / hop) : int(loud_seg["end"] / hop)] = 0.4
    loud_energy = sc.Energy(loud, hop)

    quiet_clips, _ = sc.select_clips(segments, quiet_energy, [], duration, count_override=3)
    loud_clips, _ = sc.select_clips(segments, loud_energy, [], duration, count_override=3)

    quiet_here = next(c for c in quiet_clips if c["start"] <= loud_at <= c["end"])
    loud_here = next(c for c in loud_clips if c["start"] <= loud_at <= c["end"])
    assert loud_here["metrics"]["energy"] > quiet_here["metrics"]["energy"]
    assert loud_here["score"] >= quiet_here["score"]
    assert any("hotter" in r or "spike" in r or "builds" in r for r in loud_here["reasons"])


def test_scene_change_near_start_is_rewarded():
    sentences = WEAK + WEAK + WEAK + WEAK
    segments, duration = make_transcript(sentences)
    ctx_plain = sc.Context(
        duration=duration,
        target=sc.clip_lengths(duration)[0],
        min_len=sc.clip_lengths(duration)[1],
        max_len=sc.clip_lengths(duration)[2],
        energy=sc.Energy(),
        scenes=[],
        overall_counts=sc.Counter(),
        doc_words=10,
    )
    # First 10 sentences as separate fake sentences to score pacing directly.
    fake = sc.build_sentences(segments)
    start = fake[1].start
    end = fake[2].end
    plain, _ = sc.score_pacing(start, end, fake[1:3], sum(len(sc.raw_words(s.text)) for s in fake[1:3]), ctx_plain)

    ctx_scene = sc.Context(**{**ctx_plain.__dict__, "scenes": [start + 0.3]})
    with_scene, events = sc.score_pacing(start, end, fake[1:3], sum(len(sc.raw_words(s.text)) for s in fake[1:3]), ctx_scene)
    assert with_scene > plain
    assert any("scene change" in text.lower() for _, text in events)


def test_audio_only_video_uses_energy_peaks_and_fills_about_ten():
    hop = 0.25
    duration = 300.0
    rng = np.random.default_rng(7)
    rms = (0.05 + rng.random(int(duration / hop) + 4) * 0.01).astype(np.float32)
    peaks = [30.0, 95.0, 160.0, 225.0]
    for peak in peaks:
        a, b = int(peak / hop), int((peak + 16) / hop)
        rms[a:b] += 0.35
    energy = sc.Energy(rms, hop)

    clips, signals = sc.select_clips([], energy, [], duration)

    assert signals["noSpeech"] is True
    assert len(clips) == 10
    assert all(c["hasSpeech"] is False for c in clips)
    assert all(c["score"] <= 98 and c["score"] >= 50 for c in clips)
    by_time = sorted(clips, key=lambda c: c["start"])
    for a, b in zip(by_time, by_time[1:]):
        assert a["end"] + 0.5 <= b["start"]
    # The highest-scoring cut must sit on the boosted energy.
    top = clips[0]
    assert any(top["start"] <= p + 10 and top["end"] >= p for p in peaks)
    assert top["metrics"]["energy"] > 70


def test_silent_short_video_still_yields_clips_without_audio():
    clips, signals = sc.select_clips([], sc.Energy(), [], 35.0)
    assert signals["noSpeech"] is True
    assert 1 <= len(clips) <= 4
    for a, b in zip(clips, clips[1:]):
        assert a["end"] + 0.4 <= b["start"]
    assert all(c["start"] >= 0 and c["end"] <= 35.01 for c in clips)
    assert all(len(c["reasons"]) >= 1 for c in clips)


def test_sentence_split_without_word_timestamps():
    segments = [
        {"start": 0.0, "end": 4.0, "text": "Here is the biggest mistake. Stop making boring intros today!"},
        {"start": 4.5, "end": 8.0, "text": "This one tip changed everything for my channel."},
    ] + [
        {"start": 8.5 + i * 4, "end": 12.0 + i * 4, "text": "Here is another simple tip that works well for creators."}
        for i in range(30)
    ]
    sentences = sc.build_sentences(segments)
    assert len(sentences) == 33
    assert sentences[0].text == "Here is the biggest mistake."
    assert sentences[1].text == "Stop making boring intros today!"
    assert sentences[0].start == pytest.approx(0.0)
    assert 0 < sentences[1].start < sentences[1].end <= 4.0


def test_cli_runs_and_writes_selection(tmp_path: Path):
    sentences = []
    for i in range(24):
        sentences.extend(STRONG if i % 4 == 0 else WEAK)
    segments, duration = make_transcript(sentences)
    analysis = tmp_path / "analysis.json"
    out = tmp_path / "clips.json"
    analysis.write_text(json.dumps({"segments": segments, "language": "en"}), encoding="utf-8")

    res = subprocess.run(
        [
            sys.executable,
            str(ROOT / "worker" / "select_clips.py"),
            "--analysis",
            str(analysis),
            "--audio",
            str(tmp_path / "missing.wav"),
            "--duration",
            str(duration),
            "--out",
            str(out),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["language"] == "en"
    assert len(payload["clips"]) == 10
    assert "clips" in res.stdout
