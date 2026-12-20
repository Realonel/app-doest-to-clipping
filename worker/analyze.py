#!/usr/bin/env python3
"""Transcribe a 16 kHz mono WAV with faster-whisper and emit word-timed JSON.

Stdout is a stream of JSON lines so the Node pipeline can show live progress.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False), flush=True)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("output")
    parser.add_argument("--model", default=os.getenv("WHISPER_MODEL", "base"))
    parser.add_argument("--models-dir", default=None)
    parser.add_argument("--duration", type=float, default=0.0)
    parser.add_argument("--caption-language", choices=["english", "hindi", "hinglish"], default="english")
    args = parser.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from caption_text import apply_caption_language

    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if not Path(args.audio).exists() or Path(args.audio).stat().st_size < 1024:
        out_path.write_text(json.dumps({"segments": [], "language": None, "model": args.model}), encoding="utf-8")
        emit({"type": "status", "message": "No audio track found — switching to visual and audio-peak selection."})
        return 0

    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    os.environ.setdefault("OMP_NUM_THREADS", "4")
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # pragma: no cover - environment problem
        emit({"type": "error", "message": f"faster-whisper is not available: {exc}"})
        return 2

    model_name = args.model
    threads = max(1, min(4, os.cpu_count() or 2))
    emit({"type": "status", "message": f"Loading the {model_name} speech model…"})
    try:
        model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
            cpu_threads=threads,
            download_root=args.models_dir,
        )
    except Exception as exc:
        emit({"type": "error", "message": f"Could not load the speech model: {exc}"})
        return 2

    started = time.time()
    target = args.caption_language
    forced_language = "en" if model_name.endswith(".en") else None

    def transcribe_pass(task: str, language: str | None, report: bool) -> tuple[list[dict], object, float]:
        segments_iter, info = model.transcribe(
            args.audio,
            language=language,
            task=task,
            beam_size=1,
            best_of=1,
            temperature=0.0,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400, "speech_pad_ms": 200},
            word_timestamps=True,
            condition_on_previous_text=False,
            without_timestamps=False,
        )
        total = float(args.duration or getattr(info, "duration", 0.0) or 0.0)
        collected: list[dict] = []
        last_emit = 0.0
        for seg in segments_iter:
            words = []
            for w in seg.words or []:
                word_text = (w.word or "").strip()
                if not word_text:
                    continue
                word_start = round(float(w.start), 3)
                word_end = round(max(word_start + 0.04, float(w.end)), 3)
                words.append(
                    {
                        "start": word_start,
                        "end": word_end,
                        "word": (w.word or ""),
                        "probability": round(float(w.probability or 0.0), 3),
                    }
                )
            text = (seg.text or "").strip()
            if not text and not words:
                continue
            collected.append(
                {
                    "start": round(float(seg.start), 3),
                    "end": round(max(float(seg.start) + 0.05, float(seg.end)), 3),
                    "text": text,
                    "words": words,
                }
            )
            if report and total > 0:
                fraction = max(0.0, min(1.0, float(seg.end) / total))
                now = time.time()
                if now - last_emit > 0.35 or fraction >= 0.999:
                    emit(
                        {
                            "type": "progress",
                            "fraction": round(fraction, 4),
                            "seconds": round(float(seg.end), 2),
                            "segments": len(collected),
                        }
                    )
                    last_emit = now
        return collected, info, total

    try:
        if target == "english":
            emit({"type": "status", "message": "Listening and writing English captions…"})
            segments, info, duration = transcribe_pass("translate", forced_language, True)
            method = "whisper-translate"
        else:
            emit({"type": "status", "message": "Listening for every word…"})
            segments, info, duration = transcribe_pass("transcribe", forced_language, True)
            source_lang = getattr(info, "language", None)
            if source_lang == "hi" or forced_language == "en" and source_lang is None:
                source_lang = source_lang or "en"
            if source_lang == "hi":
                segments, method = apply_caption_language(segments, "hi", target, args.models_dir, emit)
            else:
                if forced_language == "en" or source_lang == "en":
                    english_segments = segments
                else:
                    emit({"type": "status", "message": "Translating the speech to English first…"})
                    english_segments, _, _ = transcribe_pass("translate", source_lang, False)
                emit({"type": "progress", "fraction": 0.9, "seconds": round(duration, 2), "segments": len(segments)})
                segments, method = apply_caption_language(
                    english_segments, source_lang, target, args.models_dir, emit
                )

        source_language = getattr(info, "language", None)
        payload = {
            "language": source_language,
            "language_probability": round(float(getattr(info, "language_probability", 0.0) or 0.0), 3),
            "captionLanguage": target,
            "captionMethod": method,
            "duration": round(duration, 3),
            "model": model_name,
            "elapsed": round(time.time() - started, 2),
            "segments": segments,
        }
        out_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        emit({"type": "done", "segments": len(segments), "language": source_language, "elapsed": payload["elapsed"]})
        return 0
    except Exception as exc:
        emit({"type": "error", "message": f"Transcription failed: {exc}"})
        return 2


if __name__ == "__main__":
    sys.exit(main())
