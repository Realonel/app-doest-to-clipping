"""Contract tests for Snipwave's HTTP API.

Run against a live server (default http://127.0.0.1:3000, override with
SNIPWAVE_BASE_URL). Each test run creates its own fixture jobs under the
server's data directory (SNIPWAVE_DATA_DIR or <repo>/.data) and removes them
in teardown.
"""
from __future__ import annotations

import io
import json
import os
import shutil
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get("SNIPWAVE_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
DATA_ROOT = Path(os.environ.get("SNIPWAVE_DATA_DIR", ROOT / ".data")).resolve()
JOBS_DIR = DATA_ROOT / "jobs"

DONE_JOB = "qafixture001"
BUSY_JOB = "qafixture002"
MISSING_JOB = "qamissing001"

FIXED_TS = "2026-01-01T00:00:00.000Z"


def _bytes(seed: int, size: int = 4096) -> bytes:
    return bytes((seed + i) % 256 for i in range(size))


ASSETS = {
    "01": {"vertical": _bytes(1), "wide": _bytes(2), "poster_v": _bytes(3, 512), "poster_w": _bytes(4, 512)},
    "02": {"vertical": _bytes(5), "wide": _bytes(6), "poster_v": _bytes(7, 512), "poster_w": _bytes(8, 512)},
}


def _clip(idx: str, rank: int, hook: str) -> dict:
    a = ASSETS[idx]
    return {
        "id": idx,
        "rank": rank,
        "start": float(rank * 10),
        "end": float(rank * 10 + 9),
        "duration": 9.0,
        "score": 90 - rank,
        "hook": hook,
        "summary": "Fixture summary",
        "transcript": "Fixture transcript",
        "reasons": ["Fixture reason"],
        "metrics": {"hook": 80, "energy": 70, "payoff": 75, "pacing": 85},
        "words": 3,
        "hasSpeech": True,
        "vertical": {"file": f"clips/{idx}-vertical.mp4", "poster": f"clips/{idx}-vertical.jpg", "bytes": len(a["vertical"])},
        "wide": {"file": f"clips/{idx}-wide.mp4", "poster": f"clips/{idx}-wide.jpg", "bytes": len(a["wide"])},
    }


def _write_fixture_job(job_id: str, *, stage: str, clips: list[dict]) -> Path:
    job_dir = JOBS_DIR / job_id
    (job_dir / "clips").mkdir(parents=True, exist_ok=True)
    for idx, a in ASSETS.items():
        (job_dir / f"clips/{idx}-vertical.mp4").write_bytes(a["vertical"])
        (job_dir / f"clips/{idx}-wide.mp4").write_bytes(a["wide"])
        (job_dir / f"clips/{idx}-vertical.jpg").write_bytes(a["poster_v"])
        (job_dir / f"clips/{idx}-wide.jpg").write_bytes(a["poster_w"])
    (job_dir / "source.jpg").write_bytes(_bytes(9, 512))
    job = {
        "id": job_id,
        "createdAt": FIXED_TS,
        "updatedAt": FIXED_TS,
        "sourceType": "upload",
        "title": "Fixture video",
        "thumb": "source.jpg",
        "duration": 20.0,
        "width": 1920,
        "height": 1080,
        "sourceWidth": 1920,
        "sourceHeight": 1080,
        "stage": stage,
        "progress": 100 if stage == "done" else 10,
        "message": "Done" if stage == "done" else "Working…",
        "clips": clips,
        "clipCount": len(clips),
        "totalClipSeconds": sum(c["duration"] for c in clips),
    }
    (job_dir / "job.json").write_text(json.dumps(job, indent=2), encoding="utf-8")
    return job_dir


@pytest.fixture(scope="session", autouse=True)
def fixture_jobs():
    created = [
        _write_fixture_job(DONE_JOB, stage="done", clips=[_clip("01", 1, "First hook"), _clip("02", 2, "Second hook")]),
        _write_fixture_job(BUSY_JOB, stage="ingesting", clips=[]),
    ]
    try:
        status, _, _ = req("/api/jobs/" + DONE_JOB)
        assert status == 200
    except Exception as exc:  # noqa: BLE001
        for d in created:
            shutil.rmtree(d, ignore_errors=True)
        pytest.fail(
            f"Snipwave server not reachable at {BASE_URL} ({exc}). "
            "Start it first, e.g. `npm run build && npx next start -p 3000`."
        )
    yield
    for d in created:
        shutil.rmtree(d, ignore_errors=True)


class Headers(dict):
    def __init__(self, items):
        super().__init__((k.lower(), v) for k, v in items)

    def __getitem__(self, key):
        return super().__getitem__(key.lower())

    def get(self, key, default=None):
        return super().get(key.lower(), default)


def req(path: str, *, method: str = "GET", body: bytes | None = None, headers: dict[str, str] | None = None):
    url = BASE_URL + path
    request = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(request, timeout=30) as res:
            return res.status, Headers(res.headers.items()), res.read()
    except urllib.error.HTTPError as err:
        return err.code, Headers(err.headers.items()), err.read()


def post_json(path: str, payload, raw: bytes | None = None):
    body = raw if raw is not None else json.dumps(payload).encode("utf-8")
    return req(path, method="POST", body=body, headers={"Content-Type": "application/json"})


def post_form(path: str, fields: dict[str, str], file: tuple[str, bytes] | None = None):
    boundary = "----snipwaveqatest"
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode())
    if file is not None:
        filename, content = file
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\n"
            "Content-Type: application/octet-stream\r\n\r\n".encode() + content + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode())
    body = b"".join(parts)
    return req(path, method="POST", body=body, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})


def test_done_job_contract():
    status, headers, body = req(f"/api/jobs/{DONE_JOB}")
    assert status == 200
    assert headers.get("Cache-Control") == "no-store"
    job = json.loads(body)
    assert job["id"] == DONE_JOB
    assert job["stage"] == "done"
    assert job["queuePosition"] == 0
    assert [c["id"] for c in job["clips"]] == ["01", "02"]
    assert job["clipCount"] == 2


def test_unknown_and_malformed_job_ids_return_404():
    for bad in (MISSING_JOB, "aaaaaaaa", "short", "bad%2Fid"):
        status, _, body = req(f"/api/jobs/{bad}")
        assert status == 404, bad
        err = json.loads(body)["error"]
        assert err["code"] == "NOT_FOUND"
        assert err["title"] == "That job doesn't exist"


def test_create_job_rejects_missing_or_non_youtube_url():
    status, _, body = post_json("/api/jobs", {})
    assert status == 400
    assert json.loads(body)["error"]["code"] == "INVALID_URL"

    status, _, body = post_json("/api/jobs", {"url": "   "})
    assert status == 400
    assert json.loads(body)["error"]["title"] == "Paste a YouTube link first"

    status, _, body = post_json("/api/jobs", {"url": "https://example.com/video"})
    assert status == 400
    err = json.loads(body)["error"]
    assert err["code"] == "INVALID_URL"
    assert err["title"] == "That isn't a YouTube video link"

    status, _, body = post_json("/api/jobs", None, raw=b"{bad json")
    assert status == 400
    assert json.loads(body)["error"]["code"] == "INVALID_REQUEST"


def test_upload_validation_errors():
    status, _, body = post_form("/api/jobs", {"x": "1"})
    assert status == 400
    err = json.loads(body)["error"]
    assert err["code"] == "NO_FILE"
    assert err["canUpload"] is True

    status, _, body = post_form("/api/jobs", {}, file=("empty.mp4", b""))
    assert status == 400
    assert json.loads(body)["error"]["code"] == "EMPTY_FILE"

    status, _, body = post_form("/api/jobs", {}, file=("note.txt", b"hello"))
    assert status == 400
    err = json.loads(body)["error"]
    assert err["code"] == "UNSUPPORTED_FILE"
    assert err["title"] == "That file type isn't supported"


def test_clip_media_serving_and_range_requests():
    size = len(ASSETS["01"]["vertical"])
    url = f"/api/jobs/{DONE_JOB}/clips/01/video"

    status, headers, body = req(url)
    assert status == 200
    assert headers["Content-Type"] == "video/mp4"
    assert headers["Accept-Ranges"] == "bytes"
    assert body == ASSETS["01"]["vertical"]

    status, headers, body = req(url, headers={"Range": "bytes=0-99"})
    assert status == 206
    assert headers["Content-Range"] == f"bytes 0-99/{size}"
    assert body == ASSETS["01"]["vertical"][:100]

    status, headers, body = req(url, headers={"Range": "bytes=-50"})
    assert status == 206
    assert headers["Content-Range"] == f"bytes {size - 50}-{size - 1}/{size}"
    assert body == ASSETS["01"]["vertical"][-50:]

    status, headers, body = req(url, headers={"Range": "bytes=4000-"})
    assert status == 206
    assert body == ASSETS["01"]["vertical"][4000:]

    status, headers, body = req(url, headers={"Range": f"bytes={size}-"})
    assert status == 416
    assert headers["Content-Range"] == f"bytes */{size}"

    status, headers, body = req(url, headers={"Range": "bytes=abc"})
    assert status == 416
    assert headers["Content-Range"] == f"bytes */{size}"


def test_clip_download_variants_ignore_range():
    for variant, key in (("vertical", "vertical"), ("wide", "wide")):
        status, headers, body = req(
            f"/api/jobs/{DONE_JOB}/clips/01/download?variant={variant}",
            headers={"Range": "bytes=0-99"},
        )
        assert status == 200
        assert headers["Content-Type"] == "video/mp4"
        assert body == ASSETS["01"][key]
        assert headers["Content-Disposition"] == f'attachment; filename="snipwave-01-first-hook-{variant}.mp4"'


def test_posters_and_thumbnail_content_types():
    for variant, key in (("vertical", "poster_v"), ("wide", "poster_w")):
        status, headers, body = req(f"/api/jobs/{DONE_JOB}/clips/02/poster?variant={variant}")
        assert status == 200
        assert headers["Content-Type"] == "image/jpeg"
        assert body == ASSETS["02"][key]

    status, headers, body = req(f"/api/jobs/{DONE_JOB}/thumb")
    assert status == 200
    assert headers["Content-Type"] == "image/jpeg"
    assert body == _bytes(9, 512)


def test_missing_clip_or_bad_action_returns_404():
    for path in (
        f"/api/jobs/{DONE_JOB}/clips/99/video",
        f"/api/jobs/{DONE_JOB}/clips/1/video",
        f"/api/jobs/{DONE_JOB}/clips/01/evil",
        f"/api/jobs/{MISSING_JOB}/clips/01/video",
        f"/api/jobs/{MISSING_JOB}/thumb",
    ):
        status, _, _ = req(path)
        assert status == 404, path


def test_zip_contains_all_selected_variant_files():
    for variant in ("vertical", "wide"):
        status, headers, body = req(f"/api/jobs/{DONE_JOB}/zip?variant={variant}")
        assert status == 200
        assert headers["Content-Type"] == "application/zip"
        with zipfile.ZipFile(io.BytesIO(body)) as zf:
            names = sorted(zf.namelist())
            assert names == sorted([
                f"snipwave-01-first-hook-{variant}.mp4",
                f"snipwave-02-second-hook-{variant}.mp4",
            ])
            assert zf.read(f"snipwave-01-first-hook-{variant}.mp4") == ASSETS["01"][variant]
            assert zf.read(f"snipwave-02-second-hook-{variant}.mp4") == ASSETS["02"][variant]


def test_zip_for_unfinished_or_missing_job():
    status, _, body = req(f"/api/jobs/{BUSY_JOB}/zip")
    assert status == 409
    assert json.loads(body)["error"] == "Clips aren't ready yet"

    status, _, body = req(f"/api/jobs/{MISSING_JOB}/zip")
    assert status == 404
    assert json.loads(body)["error"] == "Not found"


def test_retry_contracts():
    status, _, _ = req(f"/api/jobs/{MISSING_JOB}/retry", method="POST")
    assert status == 404

    status, _, body = req(f"/api/jobs/{BUSY_JOB}/retry", method="POST")
    assert status == 202
    assert json.loads(body) == {"id": BUSY_JOB, "alreadyRunning": True}
    job = json.loads(req(f"/api/jobs/{BUSY_JOB}")[2])
    assert job["stage"] == "ingesting"
