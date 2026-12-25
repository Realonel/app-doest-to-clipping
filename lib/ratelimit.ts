import type { NextRequest } from "next/server";

type Store = Map<string, number[]>;

const globalStore = globalThis as typeof globalThis & { __snipwaveRate?: Store };

function store(): Store {
  if (!globalStore.__snipwaveRate) globalStore.__snipwaveRate = new Map();
  return globalStore.__snipwaveRate;
}

export function clientKey(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() || "local";
}

export function rateLimitState(key: string, limit: number, windowMs: number): { limited: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (store().get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length === 0) store().delete(key);
  else store().set(key, hits);
  if (hits.length >= limit) {
    const oldest = hits[0] ?? now;
    return { limited: true, retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)) };
  }
  return { limited: false, retryAfterSec: 0 };
}

export function recordHit(key: string, windowMs: number): void {
  const now = Date.now();
  const map = store();
  if (map.size > 2000) {
    for (const [k, times] of map) {
      if (times.every((t) => now - t >= windowMs)) map.delete(k);
    }
  }
  const hits = (map.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  map.set(key, hits);
}
