import { Worker } from "bullmq";
import Redis from "ioredis";
import { createRateLimitQueue } from "ai-rate-queue";
import { bullMqConnection } from "./bull-connection";
import { buildJobRuntimeEventMetadata } from "./job-runtime-event-metadata";
import { setEnqueueLogoRateLimited } from "./logo-rate-limit";
import { setupWorkerLogging } from "./worker-log";
import { processJob } from "./worker-process-job";
import { persistJobRuntimeEvent } from "./worker-runtime-events";
import { CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS, CONTENT_PLAN_TIMEOUT_MS, } from "./worker-timeouts";
import { CANCELLED_BY_USER_MARKER } from "./worker-job-cancellation";
const connection = bullMqConnection;
const RPM = parseInt(process.env.AI_RPM_LIMIT ?? "30", 10);
const QUIVER_LOGO_RPM_LIMIT = parseInt(process.env.QUIVER_LOGO_RPM_LIMIT ?? "18", 10);
export function startWorker() {
    setupWorkerLogging();
    console.log("[Worker] Timeout config", {
        contentPlanTimeoutMs: CONTENT_PLAN_TIMEOUT_MS,
        contentPlanEnsureTemplatesTimeoutMs: CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
        quiverLogoRpmLimit: QUIVER_LOGO_RPM_LIMIT,
    });
    const redis = new Redis(connection);
    const rateLimitQueue = createRateLimitQueue({
        requestsPerMinute: RPM,
        redis,
        keyPrefix: "majico-ai",
    });
    const logoRateLimitQueue = createRateLimitQueue({
        requestsPerMinute: QUIVER_LOGO_RPM_LIMIT,
        redis,
        keyPrefix: "majico-quiver-logo",
    });
    setEnqueueLogoRateLimited((fn) => logoRateLimitQueue.enqueue(fn));
    const worker = new Worker("majico-jobs", async (job) => {
        console.log("[Worker] Received job from queue", {
            bullJobId: job.id,
            jobId: job.data.jobId,
            projectId: job.data.projectId,
            type: job.data.type,
        });
        return rateLimitQueue.enqueue(() => processJob(job.data));
    }, {
        connection,
        concurrency: 5,
        lockDuration: 25 * 60 * 1000,
        lockRenewTime: 2 * 60 * 1000,
        stalledInterval: 30000,
        maxStalledCount: 1,
    });
    void import("./reconcile-orphaned-pending-jobs")
        .then(({ reconcileOrphanedPendingJobs }) => reconcileOrphanedPendingJobs())
        .then((summary) => {
        if (summary.reenqueued > 0) {
            console.log("[Worker] Reconciled orphaned pending jobs", summary);
        }
    })
        .catch((error) => {
        console.warn("[Worker] Orphaned pending job reconcile failed", {
            error: error instanceof Error ? error.message : String(error),
        });
    });
    const ORPHAN_RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
    setInterval(() => {
        void import("./reconcile-orphaned-pending-jobs")
            .then(({ reconcileOrphanedPendingJobs }) => reconcileOrphanedPendingJobs())
            .then((summary) => {
            if (summary.reenqueued > 0) {
                console.log("[Worker] Periodic orphaned pending reconcile", summary);
            }
        })
            .catch((error) => {
            console.warn("[Worker] Periodic orphaned pending reconcile failed", {
                error: error instanceof Error ? error.message : String(error),
            });
        });
    }, ORPHAN_RECONCILE_INTERVAL_MS).unref();
    void import("./release-stale-active-bull-job")
        .then(({ reconcileStaleActiveBullJobs }) => reconcileStaleActiveBullJobs())
        .then((summary) => {
        if (summary.released > 0) {
            console.log("[Worker] Released stale active BullMQ jobs", summary);
        }
    })
        .catch((error) => {
        console.warn("[Worker] Stale active BullMQ reconcile failed", {
            error: error instanceof Error ? error.message : String(error),
        });
    });
    worker.on("error", (error) => {
        void import("./release-stale-active-bull-job").then(({ parseLockRenewalFailedJobId }) => {
            const jobId = parseLockRenewalFailedJobId(error);
            if (!jobId) {
                console.error("[Worker] Error", error);
                return;
            }
            console.warn("[Worker] BullMQ lock renewal failed (orphan lock from crashed/duplicate worker)", {
                jobId,
                error: error instanceof Error ? error.message : String(error),
            });
        });
    });
    worker.on("active", (job) => {
        console.log("[Worker] Job active", {
            bullJobId: job.id,
            jobId: job.data.jobId,
            projectId: job.data.projectId,
            type: job.data.type,
        });
        void persistJobRuntimeEvent({
            eventName: "active",
            jobId: job.data.jobId,
            projectId: job.data.projectId,
            jobType: job.data.type,
            status: "processing",
            metadata: buildJobRuntimeEventMetadata({
                bullJobId: job.id ?? null,
                attemptsMade: job.attemptsMade ?? null,
                payload: job.data.payload,
            }),
        }).catch((error) => {
            console.warn("[Worker] job_runtime_events active.persist_failed", {
                jobId: job.data.jobId,
                projectId: job.data.projectId,
                type: job.data.type,
                error: error instanceof Error ? error.message : String(error),
            });
        });
    });
    worker.on("completed", (job) => {
        console.log("[Worker] Job completed", {
            bullJobId: job.id,
            jobId: job.data.jobId,
            projectId: job.data.projectId,
            type: job.data.type,
        });
        void persistJobRuntimeEvent({
            eventName: "completed",
            jobId: job.data.jobId,
            projectId: job.data.projectId,
            jobType: job.data.type,
            status: "completed",
            metadata: buildJobRuntimeEventMetadata({
                bullJobId: job.id ?? null,
                attemptsMade: job.attemptsMade ?? null,
                payload: job.data.payload,
            }),
        }).catch((error) => {
            console.warn("[Worker] job_runtime_events completed.persist_failed", {
                jobId: job.data.jobId,
                projectId: job.data.projectId,
                type: job.data.type,
                error: error instanceof Error ? error.message : String(error),
            });
        });
    });
    worker.on("failed", (job, err) => {
        const errorMessage = err?.message ?? String(err ?? "");
        if (errorMessage.includes(CANCELLED_BY_USER_MARKER)) {
            console.warn("[Worker] Job failed due to user cancellation", {
                bullJobId: job?.id,
                jobId: job?.data?.jobId,
                projectId: job?.data?.projectId,
                type: job?.data?.type,
                error: errorMessage,
            });
            return;
        }
        console.error("[Worker] Job failed", {
            bullJobId: job?.id,
            jobId: job?.data?.jobId,
            projectId: job?.data?.projectId,
            type: job?.data?.type,
            error: errorMessage,
        });
        void persistJobRuntimeEvent({
            eventName: "failed",
            jobId: job?.data?.jobId,
            projectId: job?.data?.projectId,
            jobType: job?.data?.type,
            status: "failed",
            error: errorMessage,
            metadata: buildJobRuntimeEventMetadata({
                bullJobId: job?.id ?? null,
                attemptsMade: job?.attemptsMade ?? null,
                payload: job?.data?.payload,
            }),
        }).catch((persistError) => {
            console.warn("[Worker] job_runtime_events failed.persist_failed", {
                jobId: job?.data?.jobId,
                projectId: job?.data?.projectId,
                type: job?.data?.type,
                error: persistError instanceof Error
                    ? persistError.message
                    : String(persistError),
            });
        });
        const dbJobIdForFailure = job?.data?.payload
            ?.parentJobId ?? job?.data?.jobId;
        if (!dbJobIdForFailure)
            return;
        (async () => {
            try {
                const { createServiceClient } = await import("@/lib/supabase/service-only");
                const supabase = createServiceClient();
                if (!supabase)
                    return;
                await supabase
                    .from("jobs")
                    .update({
                    status: "failed",
                    error: err instanceof Error
                        ? err.message
                        : String(err ?? "Unknown error"),
                    phase: null,
                    updated_at: new Date().toISOString(),
                })
                    .eq("id", dbJobIdForFailure)
                    .neq("status", "completed");
            }
            catch (e) {
                console.error("[Worker] Failed to persist job failure status", {
                    bullJobId: job?.id,
                    jobId: job?.data?.jobId,
                    error: e.message,
                });
            }
        })();
    });
    return worker;
}
