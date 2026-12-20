#!/usr/bin/env python3
"""Built-in Snipwave signal engine.

Reads word-timed transcript + audio RMS + scene-cut hints and picks about ten
diverse, non-overlapping moments. Every score is explainable: each clip carries
the component scores and the reasons that earned points.

Usage:
  select_clips.py --analysis analysis.json --audio audio.wav --scenes scenes.json \
                  --duration 300 --out clips.json
"""
from __future__ import annotations

import argparse
import bisect
import json
import math
import re
import wave
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

try:
    import numpy as np
except Exception:  # pragma: no cover - numpy is a declared requirement
    np = None  # type: ignore[assignment]


# ---------------------------------------------------------------------------
# Vocabulary
# ---------------------------------------------------------------------------

STOPWORDS = {
    "a", "an", "the", "and", "or", "but", "if", "so", "because", "as", "of", "to", "in", "on", "at", "for",
    "with", "from", "by", "about", "into", "over", "after", "is", "are", "was", "were", "be", "been", "being",
    "am", "do", "does", "did", "have", "has", "had", "will", "would", "can", "could", "should", "may", "might",
    "must", "i", "you", "he", "she", "it", "we", "they", "me", "him", "her", "us", "them", "my", "your", "his",
    "its", "our", "their", "this", "that", "these", "those", "there", "here", "what", "which", "who", "whom",
    "whose", "when", "where", "why", "how", "not", "no", "yes", "yeah", "just", "very", "really", "too", "also",
    "then", "than", "now", "up", "out", "off", "down", "like", "get", "got", "going", "go", "know", "think",
    "want", "make", "made", "one", "thing", "things", "stuff", "lot", "gonna", "wanna", "gotta", "okay", "ok",
    "well", "right", "um", "uh", "oh", "ah", "im", "ive", "id", "ill", "youre", "youve", "theyre", "thats",
    "theres", "whats", "dont", "doesnt", "didnt", "cant", "couldnt", "wouldnt", "isnt", "arent", "wasnt",
    "werent", "wont", "havent", "hasnt", "hadnt", "lets", "thats", "heres", "whos", "how's", "it's", "i'm",
}

POWER_WORDS = {
    "secret", "mistake", "mistakes", "truth", "never", "always", "free", "fastest", "easiest", "broke",
    "broken", "insane", "crazy", "nobody", "everyone", "actually", "best", "worst", "hack", "rule", "rules",
    "stop", "wrong", "myth", "biggest", "huge", "massive", "instant", "instantly", "proven", "simple",
    "hard", "painful", "brutal", "shocking", "dangerous", "limited", "rare", "first", "last", "only",
    "everything", "nothing", "money", "million", "billion", "dollar", "dollars", "rich", "fail", "failed",
    "failure", "win", "winning", "winner", "lose", "losing", "loser", "power", "powerful", "unfair",
    "impossible", "unstoppable", "viral", "hate", "love", "obsessed", "secret", "hiding", "warning",
}

FILLER_STARTS = (
    "um", "uh", "so ", "and ", "but ", "yeah", "like ", "okay", "ok ", "well ", "right ", "you know",
    "i mean", "basically", "anyway", "anyways", "sort of", "kind of", "hmm",
)

QUESTION_STARTS = (
    "what ", "why ", "how ", "do you", "did you", "have you", "would you", "can you", "could you", "are you",
    "is it", "is there", "who ", "where ", "when ", "which ", "should you", "will you", "what's", "what if",
    "guess what", "you know what",
)

HOOK_PHRASES = (
    "here's", "here is", "this is", "stop ", "imagine", "listen", "nobody", "everyone", "most people",
    "the biggest", "the best", "the worst", "the secret", "the truth", "what if", "let me tell you",
    "i used to", "there's a", "there is a", "turns out", "the reason", "the problem", "the real",
    "warning", "listen to me", "pay attention", "this one", "if you want", "if you're", "the number one",
)

CONTRAST_MARKERS = (
    "but ", "so ", "because", "turns out", "actually", "that's why", "that is why", "the point is",
    "the key is", "the secret is", "the trick is", "which means", "here's the thing", "in the end",
    "at the end of the day", "and that's", "that's how", "the truth is", "the lesson", "the rule is",
    "the problem is", "the answer is", "and the best part", "but here's",
)

TRAILING_BAD = {"and", "but", "so", "because", "or", "like", "um", "uh", "the", "a", "an", "to", "of", "with", "if", "when"}

LAUGH_RE = re.compile(r"\b(haha+|hahaha+|lol|lmao|rofl|that'?s funny|that is funny|so funny|hilarious|\[laughter\]|\(laughs?\))\b", re.I)
NUMBER_RE = re.compile(
    r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|fifty|hundred|thousand|million|billion|percent|first|second|third|half|double|triple)\b",
    re.I,
)
SENTENCE_END_RE = re.compile(r"[.!?…][\"')\]]*$")

CONTRAST_GLOBAL = 0.75
FALLBACK_PENALTY = 5.0


@dataclass
class Sentence:
    start: float
    end: float
    text: str
    words: list[dict] = field(default_factory=list)


def clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, value))


def clean_text(text: str) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    text = re.sub(r"\s+([,.;:!?%])", r"\1", text)
    return text


def word_key(word: str) -> str:
    return re.sub(r"[^a-z0-9']", "", (word or "").lower()).strip("'")


def raw_words(text: str) -> list[str]:
    return [w for w in re.findall(r"[A-Za-z0-9']+", text or "") if w]


def content_tokens(text: str) -> list[str]:
    out = []
    for w in raw_words(text):
        k = word_key(w)
        if len(k) > 2 and k not in STOPWORDS and not k.isdigit():
            out.append(k)
    return out


def clock(seconds: float) -> str:
    s = max(0, int(round(seconds)))
    return f"{s // 60}:{s % 60:02d}"


def truncate_words(text: str, max_chars: int) -> str:
    text = clean_text(text)
    if len(text) <= max_chars:
        return text
    cut = text[: max_chars - 1]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:-") + "…"


def make_hook(text: str) -> str:
    hook = clean_text(text).strip().strip('"“”')
    if len(hook) <= 82:
        return hook
    cut = hook[:79]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:-") + "…"


# ---------------------------------------------------------------------------
# Transcript parsing
# ---------------------------------------------------------------------------

def _words_from_tokens(tokens: list[str], start: float, end: float) -> list[dict]:
    if not tokens:
        return []
    span = max(0.2, end - start)
    weights = [max(1, len(t)) for t in tokens]
    total = sum(weights)
    out = []
    cursor = start
    for token, weight in zip(tokens, weights):
        dur = span * weight / total
        out.append({"start": round(cursor, 3), "end": round(cursor + dur, 3), "word": token})
        cursor += dur
    return out


def _sentence_from_words(words: list[dict]) -> Sentence | None:
    words = [w for w in words if (w.get("word") or "").strip()]
    if not words:
        return None
    start = float(words[0]["start"])
    end = max(float(words[-1]["end"]), start + 0.15)
    text = clean_text(" ".join(str(w["word"]).strip() for w in words))
    if not text:
        return None
    return Sentence(start=start, end=end, text=text, words=words)


def build_sentences(segments: Iterable[dict]) -> list[Sentence]:
    sentences: list[Sentence] = []
    for seg in segments or []:
        seg_start = float(seg.get("start", 0.0))
        seg_end = float(seg.get("end", seg_start + 1.0))
        words = []
        for w in seg.get("words") or []:
            text = str(w.get("word") or "").strip()
            if not text:
                continue
            try:
                ws, we = float(w["start"]), float(w["end"])
            except (KeyError, TypeError, ValueError):
                continue
            words.append({"start": ws, "end": max(ws + 0.04, we), "word": text})

        if words:
            chunk: list[dict] = []
            for idx, w in enumerate(words):
                chunk.append(w)
                nxt = words[idx + 1] if idx + 1 < len(words) else None
                gap = (nxt["start"] - w["end"]) if nxt else 0.0
                text = w["word"]
                ends = bool(SENTENCE_END_RE.search(text)) or len(chunk) >= 32 or gap > 1.15 or nxt is None
                if ends:
                    sent = _sentence_from_words(chunk)
                    if sent:
                        sentences.append(sent)
                    chunk = []
            if chunk:
                sent = _sentence_from_words(chunk)
                if sent:
                    sentences.append(sent)
        else:
            text = clean_text(str(seg.get("text") or ""))
            if not text:
                continue
            parts = [p.strip() for p in re.split(r"(?<=[.!?…])\s+", text) if p.strip()]
            if not parts:
                continue
            span = max(0.2, seg_end - seg_start)
            total_chars = sum(len(p) for p in parts) or 1
            cursor = seg_start
            for part in parts:
                dur = span * len(part) / total_chars
                toks = part.split()
                ws = _words_from_tokens(toks, cursor, cursor + dur)
                sent = _sentence_from_words(ws)
                if sent:
                    sentences.append(sent)
                cursor += dur

    # Drop nonsensical, out-of-order duplicates and stitch tiny fragments into a neighbour.
    sentences.sort(key=lambda s: (s.start, s.end))
    merged: list[Sentence] = []
    for sent in sentences:
        if merged and sent.start < merged[-1].start:
            sent.start = merged[-1].start
        if sent.end <= sent.start + 0.01:
            sent.end = sent.start + 0.15
        merged.append(sent)
    return merged


def clip_transcript(sentences: list[Sentence]) -> str:
    return clean_text(" ".join(s.text for s in sentences))


# ---------------------------------------------------------------------------
# Audio energy
# ---------------------------------------------------------------------------

class Energy:
    def __init__(self, rms: "np.ndarray | None" = None, hop: float = 0.25):
        self.rms = rms if rms is not None else np.array([], dtype=np.float32) if np is not None else None
        self.hop = hop
        if self.rms is not None and len(self.rms):
            self.sorted = np.sort(self.rms)
            self.median = float(np.percentile(self.rms, 50))
            self.mean_all = float(np.mean(self.rms))
        else:
            self.sorted = None
            self.median = 0.0
            self.mean_all = 0.0

    @property
    def empty(self) -> bool:
        return self.sorted is None or len(self.rms) == 0

    def _slice(self, start: float, end: float):
        n = len(self.rms)
        a = max(0, min(n - 1, int(math.floor(start / self.hop))))
        b = max(a + 1, min(n, int(math.ceil(end / self.hop))))
        return self.rms[a:b]

    def mean(self, start: float, end: float) -> float:
        if self.empty:
            return 0.0
        part = self._slice(start, end)
        return float(np.mean(part)) if len(part) else 0.0

    def percentile(self, value: float) -> float:
        if self.empty:
            return 0.5
        idx = int(np.searchsorted(self.sorted, value, side="right"))
        return idx / float(len(self.sorted))

    def trend(self, start: float, end: float) -> float:
        if self.empty or end - start < 3.5:
            return 1.0
        third = (end - start) / 3.0
        a = self.mean(start, start + third)
        b = self.mean(end - third, end)
        if a <= 1e-6:
            return 1.0
        return b / a

    def peak_ratio(self, start: float, end: float) -> float:
        if self.empty or end - start < 2.0:
            return 1.0
        base = self.mean(start, end)
        if base <= 1e-6:
            return 1.0
        span = 2.0
        best = base
        t = start
        while t + span <= end + 0.01:
            best = max(best, self.mean(t, t + span))
            t += 0.5
        return best / base


def load_energy(audio_path: str | None) -> Energy:
    """Compute 0.5 s RMS frames on a 0.25 s hop, streaming so multi-hour audio stays small in memory."""
    if not audio_path or not Path(audio_path).exists() or np is None:
        return Energy()
    try:
        with wave.open(audio_path, "rb") as wf:
            sr = wf.getframerate()
            channels = wf.getnchannels()
            width = wf.getsampwidth()
            total_frames = wf.getnframes()
            if width != 2 or sr <= 0 or channels <= 0 or total_frames <= 0:
                return Energy()
            hop = max(1, int(sr * 0.25))
            frame = hop * 2
            bucket_count = max(1, (total_frames + hop - 1) // hop)
            buckets = np.zeros(bucket_count, dtype=np.float64)
            chunk_frames = max(hop, int(sr * 30))
            base = 0
            while base < total_frames:
                want = min(chunk_frames, total_frames - base)
                raw = wf.readframes(want)
                if not raw:
                    break
                got = len(raw) // (2 * channels)
                if got <= 0:
                    break
                x = np.frombuffer(raw[: got * channels * 2], dtype="<i2").astype(np.float32) / 32768.0
                if channels > 1:
                    x = x.reshape(-1, channels).mean(axis=1)
                squares = x.astype(np.float64) ** 2
                n_buckets = (len(x) + hop - 1) // hop
                padded = np.zeros(n_buckets * hop, dtype=np.float64)
                padded[: len(squares)] = squares
                sums = padded.reshape(n_buckets, hop).sum(axis=1)
                b0 = base // hop
                take = min(n_buckets, bucket_count - b0)
                if take > 0:
                    buckets[b0 : b0 + take] += sums[:take]
                base += got
            if len(buckets) < 2:
                if total_frames < frame:
                    # Tiny clip: one padded window, matching the previous behaviour.
                    x = np.zeros(frame, dtype=np.float64)
                    return Energy(np.array([0.0], dtype=np.float32), 0.25)
                return Energy()
            frames = buckets[:-1] + buckets[1:]
            rms = np.sqrt(np.maximum(0.0, frames / frame)).astype(np.float32)
            return Energy(rms, 0.25)
    except Exception:
        return Energy()


# ---------------------------------------------------------------------------
# Scoring
# ---------------------------------------------------------------------------

def clip_lengths(duration: float) -> tuple[float, float, float]:
    if duration < 120:
        target, max_len = 14.0, 20.0
    elif duration < 180:
        target, max_len = 17.0, 25.0
    elif duration < 300:
        target, max_len = 20.0, 29.0
    elif duration < 720:
        target, max_len = 25.0, 36.0
    else:
        target, max_len = 32.0, 45.0
    min_len = max(6.0, target * 0.58)
    return target, min_len, min(48.0, max_len)


def desired_count(duration: float, min_len: float, gap: float = 0.6) -> int:
    fit = int((duration + gap) / (min_len + gap))
    return max(1, min(10, fit))


@dataclass
class Context:
    duration: float
    target: float
    min_len: float
    max_len: float
    energy: Energy
    scenes: list[float]
    overall_counts: Counter
    doc_words: int

    def scene_near(self, t: float, window: float = 1.6) -> bool:
        if not self.scenes:
            return False
        idx = bisect.bisect_left(self.scenes, t - window)
        return idx < len(self.scenes) and abs(self.scenes[idx] - t) <= window

    def scene_count(self, start: float, end: float) -> int:
        if not self.scenes:
            return 0
        a = bisect.bisect_left(self.scenes, start)
        b = bisect.bisect_right(self.scenes, end)
        return max(0, b - a)


def score_hook(first: Sentence) -> tuple[float, list[tuple[float, str]]]:
    low = first.text.lower().strip()
    first_tokens = [word_key(w) for w in raw_words(first.text)]
    score = 42.0
    events: list[tuple[float, str]] = []

    if any(low.startswith(p) for p in FILLER_STARTS if p.endswith(" ")) or low in {"um", "uh", "so", "and", "but", "yeah", "like", "okay", "ok", "well", "right"}:
        score -= 12
    if "?" in low or any(low.startswith(q) for q in QUESTION_STARTS):
        score += 20
        events.append((20, "Opens with a question"))
    if any(p in low[:56] for p in HOOK_PHRASES):
        score += 14
        events.append((14, "Opens with a pattern-interrupt hook"))
    if NUMBER_RE.search(" ".join(first_tokens[:10])):
        score += 10
        events.append((10, "Puts a number in the opening line"))
    if len(first_tokens) <= 14:
        score += 7
        events.append((7, "Short, punchy opening line"))
    if any(t in POWER_WORDS for t in first_tokens):
        score += 9
        events.append((9, "Leads with a high-stakes word"))
    if low.startswith(("you ", "your ", "you're", "you’re", "if you", "when you")):
        score += 5
        events.append((5, "Speaks directly to the viewer"))
    if len(first_tokens) >= 5 and SENTENCE_END_RE.search(first.text.strip()):
        score += 3
    return clamp(score, 8, 100), events


def score_energy(start: float, end: float, text: str, ctx: Context) -> tuple[float, list[tuple[float, str]]]:
    events: list[tuple[float, str]] = []
    low = text.lower()
    e = ctx.energy

    if e.empty:
        score = 46.0
    else:
        mean = e.mean(start, end)
        pct = e.percentile(mean)
        ratio = mean / max(e.median, 1e-6)
        score = 30.0 + 38.0 * pct
        if ratio > 1.08:
            lift = int(round((ratio - 1.0) * 100))
            bonus = min(18.0, (ratio - 1.0) * 60.0)
            score += bonus
            events.append((10 + bonus, f"Audio runs {lift}% hotter than the video average"))
        elif ratio < 0.86:
            score -= 15
        trend = e.trend(start, end)
        if trend > 1.12:
            score += 6
            events.append((6, "Volume builds toward the ending"))
        elif trend < 0.72:
            score -= 4
        peak = e.peak_ratio(start, end)
        if peak >= 1.9:
            score += 7
            events.append((7, "Has a noticeable spike in energy"))

    laughs = LAUGH_RE.findall(low)
    if laughs:
        score += 14
        events.append((14, "Laugh cue in the transcript"))
    exclaims = text.count("!")
    if exclaims:
        bonus = min(9, exclaims * 4)
        score += bonus
        events.append((bonus, "Exclamation lifts the delivery"))
    return clamp(score, 8, 100), events


def score_payoff(start: float, end: float, part: list[Sentence], transcript: str, ctx: Context) -> tuple[float, list[tuple[float, str]]]:
    events: list[tuple[float, str]] = []
    last = part[-1]
    last_low = last.text.lower().strip()
    zone = " ".join(s.text for s in part[-2:]).lower()
    last_tokens = [word_key(w) for w in raw_words(last.text)]
    last_len = len(raw_words(last.text))
    score = 42.0

    if any(m in zone for m in CONTRAST_MARKERS):
        score += 16
        events.append((16, "Closes with a turn that lands the point"))
    if NUMBER_RE.search(last_low):
        score += 10
        events.append((10, "Ends on a concrete number or fact"))
    if any(t in POWER_WORDS for t in last_tokens):
        score += 9
        events.append((9, "Punchline uses a high-impact word"))
    if len(part) >= 2:
        prev_words = raw_words(part[-2].text)
        if last_len <= 12 and len(prev_words) >= last_len * 1.25 + 2:
            score += 12
            events.append((12, "Ends on a short punchline after a longer setup"))
    if SENTENCE_END_RE.search(last.text.strip()):
        score += 5
    if last_low.endswith((",", ":", ";", "-", "—", "…")) or (last_tokens and last_tokens[-1] in TRAILING_BAD):
        score -= 16

    tokens = content_tokens(transcript)
    counts = Counter(tokens)
    repeated: list[tuple[str, int]] = []
    for token, count in counts.items():
        if count >= 2 and ctx.overall_counts.get(token, 0) <= max(4, int(ctx.doc_words * 0.16)):
            repeated.append((token, count))
    repeated.sort(key=lambda kv: (-kv[1], -len(kv[0]), kv[0]))
    top = repeated[:3]
    if top:
        salience = min(15.0, 4.0 * len(top))
        score += salience
        events.append((salience, f"Repeats the idea's key words ({', '.join(t for t, _ in top)})"))
    return clamp(score, 8, 100), events


def score_pacing(start: float, end: float, part: list[Sentence], words_count: int, ctx: Context) -> tuple[float, list[tuple[float, str]]]:
    events: list[tuple[float, str]] = []
    dur = max(0.1, end - start)
    n = len(part)
    score = 42.0

    if n >= 3:
        score += 16
    elif n == 2:
        score += 9
    else:
        score += 2

    avg_sentence = words_count / max(1, n)
    if 6 <= avg_sentence <= 22:
        score += 10
    elif avg_sentence > 30:
        score -= 6

    ratio = dur / ctx.target
    secs = int(round(dur))
    if 0.88 <= ratio <= 1.18:
        score += 16
        events.append((13, f"Tight {secs}-second cut"))
    elif 0.72 <= ratio <= 1.38:
        score += 10
        events.append((9, f"Comfortable {secs}-second runtime"))
    else:
        score += 2

    wps = words_count / dur
    if 2.0 <= wps <= 3.9:
        score += 12
        events.append((10, "Brisk, steady speaking pace"))
    elif 1.3 <= wps < 2.0 or 3.9 < wps <= 4.6:
        score += 6
    elif wps < 1.0:
        score -= 10

    words = [w for s in part for w in s.words]
    max_gap = 0.0
    for a, b in zip(words, words[1:]):
        max_gap = max(max_gap, b["start"] - a["end"])
    if max_gap <= 1.4:
        score += 8
        events.append((6, "No dead air inside the cut"))
    elif max_gap > 2.8:
        score -= 8

    if ctx.scene_near(start):
        score += 8
        events.append((8, "Starts on a visual scene change"))
    return clamp(score, 8, 100), events


def audio_only_window(start: float, end: float, ctx: Context, penalty: float = 0.0) -> dict:
    """Scored window for silent or music-only material (and gap filler)."""
    dur = max(0.1, end - start)
    e = ctx.energy
    events: list[tuple[float, str]] = []
    energy_events: list[tuple[float, str]] = []
    if e.empty:
        energy_score = 46.0
        energy_events = [(0.0, "No speech detected, so the strongest available stretch is used")]
        hook = "A highlight from the visual edit"
        reason_lead = "No speech detected; selected from the video's visual pacing"
    else:
        mean = e.mean(start, end)
        pct = e.percentile(mean)
        ratio = mean / max(e.median, 1e-6)
        energy_score = 30.0 + 44.0 * pct
        lift = int(round((ratio - 1.0) * 100))
        if ratio > 1.05:
            energy_score += min(14.0, (ratio - 1.0) * 40.0)
            energy_events.append((18.0, f"Audio runs {lift}% hotter than the video average"))
        trend = e.trend(start, end)
        if trend > 1.12:
            energy_score += 8
            energy_events.append((12.0, "Volume builds through the window"))
        peak = e.peak_ratio(start, end)
        if peak >= 1.8:
            energy_score += 8
            energy_events.append((11.0, "Has a noticeable spike in energy"))
        energy_score = clamp(energy_score, 8, 100)
        jump = 1.0
        if start > 3.0:
            jump = e.mean(start, min(end, start + 3.5)) / max(e.mean(max(0.0, start - 3.5), start), 1e-6)
        if jump > 1.25:
            hook = f"The drop hits at {clock(start)}"
        else:
            hook = "The loudest stretch in the video"
        reason_lead = "Audio peak: the liveliest stretch around this point"
    events.extend(energy_events)

    structure = 44.0
    ratio = dur / ctx.target
    secs = int(round(dur))
    if 0.75 <= ratio <= 1.25:
        structure += 18
        events.append((12.0, f"Tight {secs}-second cut"))
    elif ratio >= 0.45:
        structure += 10
        events.append((8.0, f"Compact {secs}-second cut"))
    scenes_here = ctx.scene_count(start, end)
    if scenes_here >= 2:
        structure += 12
        events.append((10.0, f"{scenes_here} scene changes keep it moving"))
    elif ctx.scene_near(start):
        structure += 6
        events.append((6.0, "Starts on a visual scene change"))
    if not e.empty and e.trend(start, end) > 1.12:
        structure += 6
    structure = clamp(structure, 8, 100)

    raw = 0.55 * energy_score + 0.45 * structure - penalty
    score = int(round(clamp(38 + raw * 0.64, 50, 98)))
    reasons = _pick_reasons([(12.0, reason_lead)] + events, [])
    words_count = 0
    transcript = ""
    summary = (
        f"No speech to quote in this one. This {secs}-second window is picked for its loudness, movement and cut points."
        if not e.empty
        else f"No speech or audio cues here, so this {secs}-second moment is spaced to give you a usable short."
    )
    return {
        "start": round(start, 2),
        "end": round(end, 2),
        "score": score,
        "raw": raw,
        "hook": hook,
        "summary": summary,
        "transcript": transcript,
        "reasons": reasons,
        "metrics": {
            "hook": int(round(clamp(energy_score))),
            "energy": int(round(energy_score)),
            "payoff": int(round(clamp(structure))),
            "pacing": int(round(clamp(structure))),
        },
        "words": words_count,
        "hasSpeech": False,
    }


def _pick_reasons(events: list[tuple[float, str]], extra: list[str], limit: int = 4) -> list[str]:
    ordered = sorted(enumerate(events), key=lambda pair: (-pair[1][0], pair[0]))
    out: list[str] = []
    seen: set[str] = set()
    for _, (_, text) in ordered:
        if text and text not in seen:
            out.append(text)
            seen.add(text)
        if len(out) >= limit:
            return out
    for text in extra:
        if text and text not in seen:
            out.append(text)
            seen.add(text)
        if len(out) >= limit:
            break
    return out


def evaluate_part(start: float, end: float, part: list[Sentence], ctx: Context, penalty: float = 0.0) -> dict:
    transcript = clip_transcript(part)
    words_count = len(raw_words(transcript))
    hook_score, hook_events = score_hook(part[0])
    energy_score, energy_events = score_energy(start, end, transcript, ctx)
    payoff_score, payoff_events = score_payoff(start, end, part, transcript, ctx)
    pacing_score, pacing_events = score_pacing(start, end, part, words_count, ctx)

    raw = 0.30 * hook_score + 0.25 * energy_score + 0.25 * payoff_score + 0.20 * pacing_score - penalty
    score = int(round(clamp(38 + raw * 0.64, 50, 98)))
    events = hook_events + energy_events + payoff_events + pacing_events
    extras = []
    if len(part) >= 2:
        extras.append("Complete thought with a clear beginning and end")
    if energy_score < 55 and ctx.energy.empty:
        extras.append("Picked for story and structure")
    reasons = _pick_reasons(events, extras, 4)
    return {
        "start": round(start, 2),
        "end": round(end, 2),
        "score": score,
        "raw": raw,
        "hook": make_hook(part[0].text),
        "summary": truncate_words(transcript, 240),
        "transcript": truncate_words(transcript, 900),
        "reasons": reasons,
        "metrics": {
            "hook": int(round(hook_score)),
            "energy": int(round(energy_score)),
            "payoff": int(round(payoff_score)),
            "pacing": int(round(pacing_score)),
        },
        "words": words_count,
        "hasSpeech": True,
    }


def sentence_candidates(sentences: list[Sentence], ctx: Context) -> list[dict]:
    out: list[dict] = []
    n = len(sentences)
    for i in range(n):
        raw_start = sentences[i].start
        if raw_start >= ctx.duration - 1.5:
            continue
        for j in range(i, n):
            raw_end = sentences[j].end
            span = raw_end - raw_start
            if span > ctx.max_len:
                break
            if j - i >= 14:
                break
            if span < ctx.min_len:
                continue
            start = max(0.0, raw_start - 0.15)
            end = min(ctx.duration, raw_end + 0.28)
            if end - start < 4.0:
                continue
            out.append(evaluate_part(start, end, sentences[i : j + 1], ctx))
        # Also allow a single very long sentence to be evaluated only if it fits
    return out


def overlaps(a: dict, b: dict, gap: float = 0.75) -> bool:
    return a["start"] < b["end"] + gap and b["start"] < a["end"] + gap


def free_gaps(selected: list[dict], duration: float, gap: float = 0.6) -> list[tuple[float, float]]:
    gaps: list[tuple[float, float]] = []
    cursor = 0.0
    for clip in sorted(selected, key=lambda c: c["start"]):
        g0, g1 = cursor, clip["start"] - gap
        if g1 - g0 > 1.0:
            gaps.append((max(0.0, g0), min(duration, g1)))
        cursor = max(cursor, clip["end"] + gap)
    if duration - cursor > 1.0:
        gaps.append((max(0.0, cursor), duration))
    return gaps


def best_start_in_gap(g0: float, g1: float, length: float, energy: Energy) -> float:
    if g1 - g0 <= length + 0.01:
        return g0
    if energy.empty:
        return g0 + (g1 - g0 - length) / 2.0
    best_t, best_v = g0, -1.0
    t = g0
    while t <= g1 - length + 0.01:
        v = energy.mean(t, t + length)
        trend_bonus = 1.0 + max(0.0, min(0.15, (energy.trend(t, t + length) - 1.0) * 0.5))
        v *= trend_bonus
        if v > best_v:
            best_v, best_t = v, t
        t += 0.5
    return best_t


def fill_gaps(
    selected: list[dict],
    ctx: Context,
    count: int,
    sentences: list[Sentence] | None = None,
) -> list[dict]:
    """Add sentence-aligned or audio-driven clips in the gaps until count is met."""
    selected = list(selected)
    guard = 0
    while len(selected) < count and guard < 40:
        guard += 1
        gaps = free_gaps(selected, ctx.duration, gap=0.6)
        if not gaps:
            break
        g0, g1 = max(gaps, key=lambda g: g[1] - g[0])
        gap_len = g1 - g0
        shortest = max(5.0, ctx.min_len * 0.58)
        if gap_len < shortest:
            break

        length = min(ctx.target, gap_len)
        start = best_start_in_gap(g0, g1, length, ctx.energy)
        end = min(g1, start + length)
        start = max(g0, end - length)

        inside = [s for s in (sentences or []) if s.start >= g0 - 0.05 and s.end <= g1 + 0.05 and s.start >= start - ctx.target * 0.5 and s.end <= end + 0.05]
        candidate: dict | None = None
        if inside:
            # Prefer a sentence-aligned chunk that starts near the chosen slot.
            aligned = [s for s in inside if s.start >= start - 2.0]
            chunk: list[Sentence] = []
            for s in aligned:
                if chunk and s.end - chunk[0].start > ctx.target * 1.25:
                    break
                chunk.append(s)
            if chunk:
                c_start = max(0.0, chunk[0].start - 0.15)
                c_end = min(ctx.duration, chunk[-1].end + 0.28)
                if c_end - c_start >= shortest and c_end - c_start <= ctx.max_len + 1.0:
                    if not any(overlaps({"start": c_start, "end": c_end}, k, 0.6) for k in selected):
                        candidate = evaluate_part(c_start, c_end, chunk, ctx, penalty=FALLBACK_PENALTY)
            if candidate is None:
                # No sentence chunk fits; use the audio window inside this gap.
                candidate = audio_only_window(start, end, ctx, penalty=FALLBACK_PENALTY + 2.0)
        else:
            candidate = audio_only_window(start, end, ctx, penalty=FALLBACK_PENALTY)

        if candidate is None or any(overlaps(candidate, k, 0.5) for k in selected):
            # Force-progress by carving the gap from the left with a shorter window.
            short = min(ctx.target, gap_len)
            candidate = audio_only_window(g0, g0 + short, ctx, penalty=FALLBACK_PENALTY + 4.0)
            if any(overlaps(candidate, k, 0.25) for k in selected):
                break
        selected.append(candidate)
    return selected


def select_clips(
    segments: list[dict],
    energy: Energy,
    scenes: list[float],
    duration: float,
    count_override: int | None = None,
) -> tuple[list[dict], dict]:
    duration = max(1.0, float(duration))
    if segments:
        # Trust analysis duration if it is close; use the larger of probe/transcript end.
        ends = [float(s.get("end", 0.0)) for s in segments if s.get("end")]
        if ends:
            duration = max(duration, max(ends) + 0.3)
    target, min_len, max_len = clip_lengths(duration)
    count = count_override or desired_count(duration, min_len)

    sentences = build_sentences(segments)
    doc_text = " ".join(s.text for s in sentences)
    overall_counts = Counter(content_tokens(doc_text))
    ctx = Context(
        duration=duration,
        target=target,
        min_len=min_len,
        max_len=max_len,
        energy=energy,
        scenes=scenes or [],
        overall_counts=overall_counts,
        doc_words=max(1, len(raw_words(doc_text))),
    )

    g = 0.75
    selected: list[dict] = []
    if sentences:
        candidates = sentence_candidates(sentences, ctx)
        candidates.sort(key=lambda c: (-c["raw"], c["start"]))
        for cand in candidates:
            if len(selected) >= count:
                break
            if any(overlaps(cand, k, g) for k in selected):
                continue
            selected.append(cand)
        if len(selected) < count:
            selected = fill_gaps(selected, ctx, count, sentences)
    else:
        # Audio-only or silent video: scan target-length windows and take the strongest peaks.
        # When the video is tight, shorten windows slightly so about `count` still fit.
        fit_length = (duration - 0.75 * max(0, count - 1)) / max(1, count) - 0.15
        length = min(target, max(4.5, fit_length))
        step = max(1.0, min(2.0, duration / 600.0 + 1.0))
        candidates = []
        if duration <= length + 0.01:
            candidates.append(audio_only_window(0.0, duration, ctx))
        else:
            t = 0.0
            while t + max(5.0, min_len * 0.7) <= duration + 0.01:
                ln = min(length, duration - t)
                candidates.append(audio_only_window(t, t + ln, ctx))
                t += step
        candidates.sort(key=lambda c: (-c["raw"], c["start"]))
        for cand in candidates:
            if len(selected) >= count:
                break
            if any(overlaps(cand, k, g) for k in selected):
                continue
            selected.append(cand)
        if len(selected) < count:
            selected = fill_gaps(selected, ctx, count, None)

    # If sentence mode could not reach the count with real speech, top up with audio windows.
    if sentences and len(selected) < count:
        selected = fill_gaps(selected, ctx, count, sentences)

    # Clean bounds and sort for ranking.
    for clip in selected:
        clip["start"] = round(max(0.0, min(duration - 0.5, clip["start"])), 2)
        clip["end"] = round(max(clip["start"] + 1.0, min(duration, clip["end"])), 2)
    selected.sort(key=lambda c: (-c["raw"], c["start"]))
    limit = max(1, min(15, count_override or 10))
    trimmed = []
    for clip in selected[:limit]:
        trimmed.append({k: v for k, v in clip.items() if k != "raw"})
    signals = {
        "audioSeconds": round(len(energy.rms) * energy.hop, 2) if not energy.empty else 0,
        "sentenceCount": len(sentences),
        "noSpeech": not bool(sentences),
        "sceneCount": len(scenes or []),
        "targetSeconds": target,
    }
    return trimmed, signals


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--analysis", required=True)
    parser.add_argument("--audio", default=None)
    parser.add_argument("--scenes", default=None)
    parser.add_argument("--duration", type=float, required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--count", type=int, default=None)
    args = parser.parse_args()

    try:
        analysis = json.loads(Path(args.analysis).read_text(encoding="utf-8"))
    except Exception:
        analysis = {"segments": []}
    scenes: list[float] = []
    if args.scenes and Path(args.scenes).exists():
        try:
            raw = json.loads(Path(args.scenes).read_text(encoding="utf-8"))
            scenes = [float(x) for x in raw if isinstance(x, (int, float))]
        except Exception:
            scenes = []

    energy = load_energy(args.audio)
    clips, signals = select_clips(analysis.get("segments") or [], energy, scenes, args.duration, args.count)
    payload = {"clips": clips, "signals": signals, "language": analysis.get("language")}
    Path(args.out).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"type": "done", "clips": len(clips), "noSpeech": signals["noSpeech"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
