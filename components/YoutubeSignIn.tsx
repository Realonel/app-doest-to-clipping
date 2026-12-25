"use client";

import { ChevronDown, KeyRound, LoaderCircle, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface AuthStatus {
  connected: boolean;
  source: "env" | "file" | "browser" | null;
  browser: string | null;
  cookieCount: number;
  youtubeCookies: number;
  updatedAt: string | null;
}

const BROWSERS = [
  { value: "chrome", label: "Chrome" },
  { value: "edge", label: "Edge" },
  { value: "firefox", label: "Firefox" },
  { value: "brave", label: "Brave" },
  { value: "chromium", label: "Chromium" },
  { value: "safari", label: "Safari" },
];

function browserLabel(value: string | null): string {
  if (!value) return "your browser";
  const base = value.split(":")[0].toLowerCase();
  return BROWSERS.find((b) => b.value === base)?.label ?? value;
}

function statusLabel(status: AuthStatus): string {
  if (!status.connected) return "Not connected";
  if (status.source === "browser")
    return `Connected — using ${browserLabel(status.browser)} cookies on the computer running Snipwave (sign in to YouTube in ${browserLabel(status.browser)} there first)`;
  if (status.source === "env") return `Connected — server cookies (${status.cookieCount} cookies)`;
  return `Connected — cookies.txt (${status.cookieCount} YouTube cookies)`;
}

async function failureMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: { title?: string; message?: string } };
    return data.error?.message || data.error?.title || "That didn't work. Try again.";
  } catch {
    return "That didn't work. Try again.";
  }
}

export default function YoutubeSignIn({
  defaultOpen = false,
  onStatusChange,
}: {
  defaultOpen?: boolean;
  onStatusChange?: (connected: boolean) => void;
}) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [open, setOpen] = useState(defaultOpen);
  const [browser, setBrowser] = useState("chrome");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState("");
  const [locked, setLocked] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = window.sessionStorage.getItem("snipwave-admin-token");
    if (saved) setAdminToken(saved);
  }, []);

  function adminHeaders(): Record<string, string> {
    const token = adminToken.trim();
    return token ? { "x-admin-token": token } : {};
  }

  useEffect(() => {
    let alive = true;
    fetch("/api/youtube-auth")
      .then((res) => (res.ok ? (res.json() as Promise<AuthStatus>) : null))
      .then((data) => {
        if (!alive || !data) return;
        setStatus(data);
        onStatusChange?.(data.connected);
        if (data.source === "browser" && data.browser) {
          const base = data.browser.split(":")[0].toLowerCase();
          if (BROWSERS.some((b) => b.value === base)) setBrowser(base);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [onStatusChange]);

  async function run(key: string, request: () => Promise<Response>, okMessage: string) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const res = await request();
      if (!res.ok) {
        if (res.status === 403) setLocked(true);
        setError(await failureMessage(res));
        return;
      }
      setLocked(false);
      if (adminToken.trim()) window.sessionStorage.setItem("snipwave-admin-token", adminToken.trim());
      const next = (await res.json()) as AuthStatus;
      setStatus(next);
      setNotice(okMessage);
      onStatusChange?.(next.connected);
    } catch {
      setError("Couldn't reach the studio. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  function useBrowser() {
    void run(
      "browser",
      () =>
        fetch("/api/youtube-auth", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...adminHeaders() },
          body: JSON.stringify({ browser }),
        }),
      `Saved — Snipwave will read ${browserLabel(browser)} cookies from this PC.`,
    );
  }

  function uploadCookies(file: File) {
    const form = new FormData();
    form.append("cookies", file);
    void run(
      "file",
      () => fetch("/api/youtube-auth", { method: "POST", headers: adminHeaders(), body: form }),
      "cookies.txt saved — YouTube links will use this sign-in.",
    );
  }

  function disconnect() {
    void run(
      "clear",
      () => fetch("/api/youtube-auth", { method: "DELETE", headers: adminHeaders() }),
      "YouTube sign-in removed.",
    );
  }

  const connected = status?.connected ?? false;

  return (
    <section className={`yt-auth ${open ? "is-open" : ""}`} aria-label="YouTube sign-in">
      <button
        type="button"
        className="yt-auth-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <KeyRound size={18} aria-hidden="true" />
        <span>YouTube sign-in</span>
        <span className={`yt-auth-pill ${connected ? "is-on" : ""}`}>{connected ? "Connected" : "Optional"}</span>
        <ChevronDown size={18} aria-hidden="true" className="yt-auth-chevron" />
      </button>
      {open && (
        <div className="yt-auth-body">
          <p className="yt-auth-status" role="status">
            {status ? statusLabel(status) : "Checking sign-in…"}
          </p>
          <p className="yt-auth-help">
            If YouTube asks this machine to sign in before sharing a link, connect a signed-in YouTube session here. On
            your own PC, sign in to YouTube in your browser and pick it below. On a server, upload a cookies.txt export
            from a signed-in browser.
          </p>
          <div className="yt-auth-row">
            <label htmlFor="yt-browser" className="sr-only">
              Browser signed in to YouTube
            </label>
            <select
              id="yt-browser"
              className="option-select yt-auth-select"
              value={browser}
              onChange={(e) => setBrowser(e.target.value)}
              disabled={busy !== null}
            >
              {BROWSERS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-quiet yt-auth-btn" onClick={useBrowser} disabled={busy !== null}>
              {busy === "browser" ? (
                <LoaderCircle className="spin" size={16} aria-hidden="true" />
              ) : (
                <KeyRound size={16} aria-hidden="true" />
              )}
              Use my browser
            </button>
            <button
              type="button"
              className="btn btn-quiet yt-auth-btn"
              onClick={() => fileRef.current?.click()}
              disabled={busy !== null}
            >
              {busy === "file" ? (
                <LoaderCircle className="spin" size={16} aria-hidden="true" />
              ) : (
                <Upload size={16} aria-hidden="true" />
              )}
              Upload cookies.txt
            </button>
            {connected && status?.source !== "env" && (
              <button
                type="button"
                className="btn btn-quiet yt-auth-btn"
                onClick={disconnect}
                disabled={busy !== null}
              >
                {busy === "clear" ? (
                  <LoaderCircle className="spin" size={16} aria-hidden="true" />
                ) : (
                  <Trash2 size={16} aria-hidden="true" />
                )}
                Remove
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".txt,text/plain"
              className="sr-only"
              tabIndex={-1}
              aria-label="Upload a cookies.txt file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) uploadCookies(file);
                e.target.value = "";
              }}
            />
          </div>
          {locked && (
            <label className="yt-auth-token">
              <span>Server admin token (hosted Snipwave only)</span>
              <input
                type="password"
                value={adminToken}
                onChange={(e) => setAdminToken(e.target.value)}
                placeholder="SNIPWAVE_ADMIN_TOKEN"
                autoComplete="off"
              />
            </label>
          )}
          {notice && (
            <p className="yt-auth-notice" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="yt-auth-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
