import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

/**
 * Server-owner-only actions (like changing the shared YouTube sign-in) are allowed when:
 * - SNIPWAVE_ADMIN_TOKEN is set and the request carries it in `x-admin-token` or
 *   `Authorization: Bearer <token>`; or
 * - no token is configured and the app runs locally (SNIPWAVE_LOCAL_MODE=1) or in dev.
 * A hosted production server with no token fails closed.
 */
export function isAdminRequest(req: NextRequest): boolean {
  const expected = process.env.SNIPWAVE_ADMIN_TOKEN?.trim();
  if (!expected) {
    return process.env.SNIPWAVE_LOCAL_MODE === "1" || process.env.NODE_ENV !== "production";
  }
  const header = req.headers.get("x-admin-token") || "";
  const auth = req.headers.get("authorization") || "";
  const supplied = (header || auth.replace(/^Bearer\s+/i, "")).trim();
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
