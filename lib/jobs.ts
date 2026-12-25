import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Job } from "./types";

export const DATA_ROOT = process.env.SNIPWAVE_DATA_DIR
  ? path.resolve(process.env.SNIPWAVE_DATA_DIR)
  : path.join(process.cwd(), ".data");
export const JOBS_DIR = path.join(DATA_ROOT, "jobs");

const ID_RE = /^[a-z0-9]{8,32}$/;

export function isValidJobId(id: string): boolean {
  return ID_RE.test(id);
}

export function jobDir(id: string): string {
  if (!isValidJobId(id)) throw new Error("Invalid job id");
  return path.join(JOBS_DIR, id);
}

export function jobFile(id: string, ...parts: string[]): string {
  return path.join(jobDir(id), ...parts);
}

async function writeJob(job: Job): Promise<void> {
  const dir = jobDir(job.id);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `job.json.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  await fs.writeFile(tmp, JSON.stringify(job, null, 2), "utf8");
  await fs.rename(tmp, path.join(dir, "job.json"));
}

export async function createJob(init: Partial<Job> & { sourceType: Job["sourceType"] }): Promise<Job> {
  const now = new Date().toISOString();
  const id = `${Date.now().toString(36)}${randomBytes(4).toString("hex")}`;
  const { sourceType, ...rest } = init;
  const job: Job = {
    id,
    createdAt: now,
    updatedAt: now,
    title: init.title?.trim() || "Untitled video",
    stage: "queued",
    progress: 0,
    message: "Waiting for the cutting table…",
    clips: [],
    clipCount: 0,
    totalClipSeconds: 0,
    ...rest,
    sourceType,
  };
  await writeJob(job);
  return job;
}

export async function readJob(id: string): Promise<Job | null> {
  if (!isValidJobId(id)) return null;
  try {
    const raw = await fs.readFile(jobFile(id, "job.json"), "utf8");
    return JSON.parse(raw) as Job;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

const jobLocks = new Map<string, Promise<unknown>>();

export async function updateJob(id: string, patch: Partial<Job>): Promise<Job> {
  const previous = jobLocks.get(id) || Promise.resolve();
  const run = previous.catch(() => {}).then(async () => {
    const current = await readJob(id);
    if (!current) throw new Error(`Job ${id} not found`);
    const next: Job = { ...current, ...patch, updatedAt: new Date().toISOString() };
    await writeJob(next);
    return next;
  });
  jobLocks.set(id, run);
  try {
    return await run;
  } finally {
    if (jobLocks.get(id) === run) jobLocks.delete(id);
  }
}

type QueueEntry = { id: string; task: () => Promise<void> };

type QueueState = {
  running: boolean;
  pending: QueueEntry[];
  activeId: string | null;
};

const globalQueue = globalThis as typeof globalThis & { __snipwaveQueue?: QueueState };

function queueState(): QueueState {
  if (!globalQueue.__snipwaveQueue) {
    globalQueue.__snipwaveQueue = { running: false, pending: [], activeId: null };
  }
  return globalQueue.__snipwaveQueue;
}

export function enqueueJob(id: string, task: () => Promise<void>): void {
  const q = queueState();
  if (q.pending.some((e) => e.id === id) || q.activeId === id) return;
  q.pending.push({ id, task });
  void pumpQueue();
}

export function queuedJobCount(): number {
  const q = queueState();
  return q.pending.length + (q.activeId ? 1 : 0);
}

export function queuePosition(id: string): number {
  const q = queueState();
  const idx = q.pending.findIndex((e) => e.id === id);
  return idx >= 0 ? idx + 1 : 0;
}

async function pumpQueue(): Promise<void> {
  const q = queueState();
  if (q.running) return;
  q.running = true;
  try {
    while (q.pending.length > 0) {
      const entry = q.pending.shift()!;
      q.activeId = entry.id;
      try {
        await entry.task();
      } catch (err) {
        console.error(`[snipwave] job ${entry.id} crashed:`, err);
      }
      q.activeId = null;
    }
  } finally {
    q.running = false;
  }
}
