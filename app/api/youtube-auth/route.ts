import { NextRequest, NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin";
import { AppError, toJobError } from "@/lib/errors";
import {
  clearYoutubeAuth,
  isCookieBrowser,
  saveBrowserSignIn,
  saveCookiesFile,
  validateCookiesText,
  youtubeAuthStatus,
} from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_COOKIES_BYTES = 2 * 1024 * 1024;

function fail(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json({ error: toJobError(err) }, { status: 400 });
  }
  return NextResponse.json(
    { error: { code: "AUTH_FAILED", title: "Couldn't update YouTube sign-in", message: "Try again in a moment." } },
    { status: 500 },
  );
}

async function statusResponse(cacheControl = "no-store"): Promise<NextResponse> {
  return NextResponse.json(youtubeAuthStatus(), { headers: { "Cache-Control": cacheControl } });
}

function adminOnly(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "ADMIN_ONLY",
        title: "YouTube sign-in is locked",
        message: "Only the person running this Snipwave server can change its YouTube sign-in.",
      },
    },
    { status: 403 },
  );
}

export async function GET(): Promise<NextResponse> {
  return statusResponse();
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isAdminRequest(req)) return adminOnly();
  try {
    const type = req.headers.get("content-type") || "";
    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      const entry = form.get("cookies");
      if (!(entry instanceof File) || entry.size === 0) {
        throw new AppError(
          "NO_COOKIES",
          "Pick a cookies.txt file first",
          "Choose the cookies.txt file you exported from your signed-in browser.",
        );
      }
      if (entry.size > MAX_COOKIES_BYTES) {
        throw new AppError(
          "COOKIES_TOO_LARGE",
          "That cookies file is too large",
          "cookies.txt files are normally a few dozen KB. Export the cookies for youtube.com only and try again.",
        );
      }
      const text = await entry.text();
      validateCookiesText(text);
      await saveCookiesFile(text);
      return statusResponse();
    }

    const body = (await req.json().catch(() => null)) as { browser?: unknown; clear?: unknown } | null;
    if (!body) {
      throw new AppError("INVALID_REQUEST", "Couldn't read that request", "Send a browser name or a cookies.txt file.");
    }
    if (body.clear === true) {
      await clearYoutubeAuth();
      return statusResponse();
    }
    if (typeof body.browser === "string" && isCookieBrowser(body.browser)) {
      await saveBrowserSignIn(body.browser);
      return statusResponse();
    }
    throw new AppError(
      "INVALID_BROWSER",
      "Pick a supported browser",
      "Supported browsers are Chrome, Edge, Firefox, Brave, Chromium and Safari.",
    );
  } catch (err) {
    return fail(err);
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  if (!isAdminRequest(req)) return adminOnly();
  try {
    await clearYoutubeAuth();
    return statusResponse();
  } catch (err) {
    return fail(err);
  }
}
