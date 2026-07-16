import Redis from "ioredis";
import { bullMqConnection } from "./bull-connection";
import { enqueueJob, getQueue, majicoQueueName, } from "./client";
function bullKey(jobId, suffix) {
    return suffix
        ? `bull:${majicoQueueName}:${jobId}:${suffix}`
        : `bull:${majicoQueueName}:${jobId}`;
}
/**
 * Clears a BullMQ active lock left by a dead worker, removes the queue entry,
 * and optionally resets the DB row + re-enqueues.
 */
export async function releaseStaleActiveBullJob(args) {
    const { jobId, reenqueue = true, resetDbStatus = "pending", dbError = "[worker_recovery] Released stale BullMQ active lock and re-enqueued", } = args;
    const queue = getQueue();
    if (!queue) {
        return {
            jobId,
            released: false,
            reenqueued: false,
            previousState: null,
            reason: "queue_unavailable",
        };
    }
    const job = await queue.getJob(jobId);
    const previousState = job ? await job.getState() : null;
    if (!job) {
        return {
            jobId,
            released: false,
            reenqueued: false,
            previousState: null,
            reason: "bull_job_missing",
        };
    }
    if (previousState !== "active") {
        return {
            jobId,
            released: false,
            reenqueued: false,
            previousState,
            reason: "not_active",
        };
    }
    const redis = new Redis(bullMqConnection);
    try {
        await redis.del(bullKey(jobId, "lock"));
        await redis.lrem(`bull:${majicoQueueName}:active`, 0, jobId);
        try {
            await job.remove();
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes("locked by another worker")) {
                throw error;
            }
            await redis.del(bullKey(jobId));
            await redis.lrem(`bull:${majicoQueueName}:active`, 0, jobId);
        }
    }
    finally {
        await redis.quit();
    }
    let reenqueued = false;
    const { createServiceClient } = await import("@/lib/supabase/service-only");
    const supabase = createServiceClient();
    if (supabase) {
        const { data: row } = await supabase
            .from("jobs")
            .select("project_id, type, payload, status")
            .eq("id", jobId)
            .maybeSingle();
        if (row?.project_id && row?.type) {
            if (resetDbStatus === "pending") {
                await supabase
                    .from("jobs")
                    .update({
                    status: "pending",
                    error: null,
                    phase: 0,
                    updated_at: new Date().toISOString(),
                })
                    .eq("id", jobId)
                    .in("status", ["pending", "queued", "processing"]);
            }
            else {
                await supabase
                    .from("jobs")
                    .update({
                    status: "failed",
                    error: dbError,
                    phase: null,
                    updated_at: new Date().toISOString(),
                })
                    .eq("id", jobId)
                    .in("status", ["pending", "queued", "processing"]);
            }
            if (reenqueue && resetDbStatus === "pending") {
                const payload = row.payload &&
                    typeof row.payload === "object" &&
                    !Array.isArray(row.payload)
                    ? row.payload
                    : undefined;
                const bullId = await enqueueJob({
                    jobId,
                    projectId: row.project_id,
                    type: row.type,
                    payload,
                });
                reenqueued = !!bullId;
            }
        }
    }
    return { jobId, released: true, reenqueued, previousState };
}
/**
 * Releases BullMQ active locks for DB `processing` rows that have not updated
 * recently (worker crash / lock renewal failure).
 */
export async function reconcileStaleActiveBullJobs(args) {
    const staleMs = Math.max(args?.staleMs ?? 8 * 60 * 1000, 60_000);
    const limit = Math.max(1, args?.limit ?? 25);
    const cutoff = new Date(Date.now() - staleMs).toISOString();
    const queue = getQueue();
    if (!queue)
        return { scanned: 0, released: 0 };
    const { createServiceClient } = await import("@/lib/supabase/service-only");
    const supabase = createServiceClient();
    if (!supabase)
        return { scanned: 0, released: 0 };
    const { data: rows, error } = await supabase
        .from("jobs")
        .select("id, project_id, type, payload, updated_at")
        .eq("status", "processing")
        .lt("updated_at", cutoff)
        .order("updated_at", { ascending: true })
        .limit(limit);
    if (error || !Array.isArray(rows) || rows.length === 0) {
        return { scanned: 0, released: 0 };
    }
    let released = 0;
    for (const raw of rows) {
        const row = raw;
        if (!row.id)
            continue;
        const bullJob = await queue.getJob(row.id);
        const state = bullJob ? await bullJob.getState() : null;
        if (state !== "active")
            continue;
        const result = await releaseStaleActiveBullJob({
            jobId: row.id,
            reenqueue: true,
            resetDbStatus: "pending",
        });
        if (result.released) {
            released += 1;
            console.log("[Queue] Released stale active BullMQ job", {
                jobId: row.id,
                projectId: row.project_id,
                type: row.type,
                reenqueued: result.reenqueued,
            });
        }
    }
    return { scanned: rows.length, released };
}
export function parseLockRenewalFailedJobId(error) {
    const message = error instanceof Error ? error.message : String(error ?? "");
    const match = message.match(/could not renew lock for job ([0-9a-f-]{36})/i);
    return match?.[1] ?? null;
}
