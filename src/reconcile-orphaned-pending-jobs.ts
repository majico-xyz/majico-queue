import type { Queue } from "bullmq";
import type { JobType } from "@/lib/db/types";
import { enqueueJob, getQueue, type MajicoJobData } from "./client";

type PendingJobRow = {
  id: string;
  project_id: string;
  type: JobType;
  payload: Record<string, unknown> | null;
};

/** Bull states that mean the DB pending row still has a live queue entry. */
const ACTIVE_BULL_STATES = new Set([
  "waiting",
  "delayed",
  "active",
  "prioritized",
  "waiting-children",
]);

export function shouldReenqueueOrphanedBullJob(
  state: string | null | undefined
): boolean {
  if (!state) return true;
  return !ACTIVE_BULL_STATES.has(state);
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error("redis_op_timeout")), timeoutMs);
    }),
  ]);
}

async function bullJobNeedsReenqueue(
  queue: Queue<MajicoJobData>,
  jobId: string
): Promise<boolean> {
  try {
    const job = await withTimeout(queue.getJob(jobId), 3_000);
    if (!job) return true;
    const state = await withTimeout(job.getState(), 3_000);
    return shouldReenqueueOrphanedBullJob(state);
  } catch {
    return true;
  }
}

async function clearTerminalBullJob(
  queue: Queue<MajicoJobData>,
  jobId: string
): Promise<void> {
  try {
    const existing = await withTimeout(queue.getJob(jobId), 3_000);
    if (!existing) return;
    const state = await withTimeout(existing.getState(), 3_000);
    if (state === "completed" || state === "failed") {
      await withTimeout(existing.remove(), 3_000);
    }
  } catch {
    // Best-effort cleanup before re-add.
  }
}

/**
 * Re-enqueue DB rows stuck in `pending`/`queued` when BullMQ lost the job
 * (Redis restart, worker crash before pickup, etc.).
 */
export async function reconcileOrphanedPendingJobs(args?: {
  limit?: number;
}): Promise<{ scanned: number; reenqueued: number }> {
  const limit = Math.max(1, args?.limit ?? 50);
  const queue = getQueue();
  if (!queue) return { scanned: 0, reenqueued: 0 };

  const { createServiceClient } = await import("@/lib/supabase/service-only");
  const supabase = createServiceClient();
  if (!supabase) return { scanned: 0, reenqueued: 0 };

  const { data: rows, error } = await supabase
    .from("jobs")
    .select("id, project_id, type, payload")
    .in("status", ["pending", "queued"])
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error || !Array.isArray(rows) || rows.length === 0) {
    return { scanned: 0, reenqueued: 0 };
  }

  let reenqueued = 0;
  for (const raw of rows) {
    const row = raw as PendingJobRow;
    if (!row.id || !row.project_id || !row.type) continue;

    const needsReenqueue = await bullJobNeedsReenqueue(queue, row.id);
    if (!needsReenqueue) continue;

    await clearTerminalBullJob(queue, row.id);
    const payload =
      row.payload &&
      typeof row.payload === "object" &&
      !Array.isArray(row.payload)
        ? (row.payload as Record<string, unknown>)
        : undefined;

    const bullId = await enqueueJob({
      jobId: row.id,
      projectId: row.project_id,
      type: row.type,
      payload,
    });
    if (!bullId) {
      console.warn("[Queue] Failed to re-enqueue orphaned pending job", {
        jobId: row.id,
        projectId: row.project_id,
        type: row.type,
      });
      continue;
    }

    reenqueued += 1;
    console.log("[Queue] Re-enqueued orphaned pending job", {
      jobId: row.id,
      projectId: row.project_id,
      type: row.type,
      bullJobId: bullId,
    });
  }

  return { scanned: rows.length, reenqueued };
}
