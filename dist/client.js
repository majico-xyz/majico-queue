import { Queue } from "bullmq";
import { bullMqConnection } from "./bull-connection";
const connection = bullMqConnection;
export const majicoQueueName = "majico-jobs";
let queue = null;
export function getQueue() {
    if (queue)
        return queue;
    try {
        queue = new Queue(majicoQueueName, {
            connection,
            defaultJobOptions: {
                removeOnComplete: { count: 1000 },
                removeOnFail: false,
                attempts: 3,
                backoff: { type: "exponential", delay: 2000 },
            },
        });
        return queue;
    }
    catch {
        return null;
    }
}
function isRedisConnectionError(err) {
    if (err && typeof err === "object" && "code" in err) {
        if (err.code === "ECONNREFUSED")
            return true;
    }
    if (err instanceof AggregateError && err.cause) {
        return isRedisConnectionError(err.cause);
    }
    return false;
}
export async function enqueueJob(data) {
    const q = getQueue();
    if (!q)
        return null;
    try {
        const job = await q.add(data.type, data, { jobId: data.jobId });
        console.log("[Queue] Enqueued job", {
            queue: majicoQueueName,
            bullJobId: job.id,
            jobId: data.jobId,
            projectId: data.projectId,
            type: data.type,
        });
        return job.id ?? null;
    }
    catch (err) {
        if (isRedisConnectionError(err)) {
            console.error("[Queue] Redis connection failed while enqueuing job; disabling queue for this process. " +
                "Jobs will fall back to synchronous execution in API routes until Redis is available again.");
            queue = null;
        }
        return null;
    }
}
export async function cancelEnqueuedJob(jobId) {
    const q = getQueue();
    if (!q)
        return { removed: false, state: null };
    try {
        const job = await q.getJob(jobId);
        if (!job)
            return { removed: false, state: null };
        const state = await job.getState();
        if (state === "waiting" ||
            state === "delayed" ||
            state === "prioritized" ||
            state === "waiting-children") {
            await job.remove();
            return { removed: true, state };
        }
        return { removed: false, state };
    }
    catch {
        return { removed: false, state: null };
    }
}
