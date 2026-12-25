"""Contract tests for the YouTube sign-in endpoints.

Run against a live server (default http://127.0.0.1:3000, override with
SNIPWAVE_BASE_URL). Any existing sign-in files in the server's data directory
are restored after the run.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get("SNIPWAVE_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
DATA_ROOT = Path(os.environ.get("SNIPWAVE_DATA_DIR", ROOT / ".data")).resolve()

VALID_COOKIES = (
    "# Netscape HTTP Cookie File\n"
    ".youtube.com\tTRUE\t/\tTRUE\t1767225600\tSID\tfixture-sid\n"
    ".google.com\tTRUE\t/\tTRUE\t1767225600\tSAPISID\tfixture-sapisid\n"
)


def request(method: str, path: str, *, body: bytes | None = None, headers: dict[str, str] | None = None):
    req = urllib.request.Request(BASE_URL + path, data=body, method=method)
    for key, value in (headers or {}).items():
        req.add_header(key, value)
    admin_token = os.environ.get("SNIPWAVE_ADMIN_TOKEN")
    if admin_token:
        req.add_header("x-admin-token", admin_token)
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            return res.status, dict(res.headers.items()), res.read()
    except urllib.error.HTTPError as err:
        return err.code, dict(err.headers.items()), err.read()


def multipart(field: str, filename: str, content: bytes) -> tuple[bytes, str]:
    boundary = "----snipwavefixtureboundary"
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
        "Content-Type: text/plain\r\n\r\n"
    ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
    return body, f"multipart/form-data; boundary={boundary}"


@pytest.fixture(scope="module", autouse=True)
def restore_auth_files():
    saved: dict[Path, bytes] = {}
    for name in ("yt-cookies.txt", "yt-browser.txt"):
        path = DATA_ROOT / name
        if path.exists():
            saved[path] = path.read_bytes()
    yield
    for name in ("yt-cookies.txt", "yt-browser.txt"):
        path = DATA_ROOT / name
        if path in saved:
            path.write_bytes(saved[path])
        elif path.exists():
            path.unlink()


@pytest.fixture(autouse=True)
def clean_auth():
    if (DATA_ROOT / "yt-browser.txt").exists() or (DATA_ROOT / "yt-cookies.txt").exists():
        request("DELETE", "/api/youtube-auth")
    yield


def test_status_reports_disconnected_shape():
    status, headers, raw = request("GET", "/api/youtube-auth")
    assert status == 200
    assert headers.get("Cache-Control", headers.get("cache-control")) == "no-store"
    data = json.loads(raw)
    assert set(data) >= {"connected", "source", "browser", "cookieCount", "youtubeCookies", "updatedAt"}
    if not os.environ.get("YTDLP_COOKIES_FILE") and not os.environ.get("YTDLP_COOKIES_FROM_BROWSER"):
        assert data["connected"] is False
        assert data["source"] is None


def test_upload_rejects_file_without_cookies():
    body, content_type = multipart("cookies", "notes.txt", b"just some text\nno cookie rows here\n")
    status, _, raw = request("POST", "/api/youtube-auth", body=body, headers={"Content-Type": content_type})
    assert status == 400
    assert json.loads(raw)["error"]["code"] == "INVALID_COOKIES"


def test_upload_rejects_cookies_without_youtube():
    body, content_type = multipart("cookies", "cookies.txt", b"# Netscape HTTP Cookie File\n.example.com\tTRUE\t/\tFALSE\t0\tk\tv\n")
    status, _, raw = request("POST", "/api/youtube-auth", body=body, headers={"Content-Type": content_type})
    assert status == 400
    assert json.loads(raw)["error"]["code"] == "INVALID_COOKIES"


def test_upload_connect_and_remove_cookies_file():
    body, content_type = multipart("cookies", "cookies.txt", VALID_COOKIES.encode())
    status, _, raw = request("POST", "/api/youtube-auth", body=body, headers={"Content-Type": content_type})
    assert status == 200
    data = json.loads(raw)
    assert data["connected"] is True
    assert data["source"] == "file"
    assert data["cookieCount"] == 2
    assert data["youtubeCookies"] == 1
    saved = DATA_ROOT / "yt-cookies.txt"
    assert saved.exists()
    assert (saved.stat().st_mode & 0o777) == 0o600

    status, _, raw = request("DELETE", "/api/youtube-auth")
    assert status == 200
    assert json.loads(raw)["connected"] is False
    assert not saved.exists()


def test_browser_choice_validation_and_save():
    status, _, raw = request(
        "POST",
        "/api/youtube-auth",
        body=json.dumps({"browser": "netscape"}).encode(),
        headers={"Content-Type": "application/json"},
    )
    assert status == 400
    assert json.loads(raw)["error"]["code"] == "INVALID_BROWSER"

    status, _, raw = request(
        "POST",
        "/api/youtube-auth",
        body=json.dumps({"browser": "chrome"}).encode(),
        headers={"Content-Type": "application/json"},
    )
    assert status == 200
    data = json.loads(raw)
    assert data["connected"] is True
    assert data["source"] == "browser"
    assert data["browser"] == "chrome"

    status, _, raw = request("GET", "/api/youtube-auth")
    assert json.loads(raw)["source"] == "browser"
