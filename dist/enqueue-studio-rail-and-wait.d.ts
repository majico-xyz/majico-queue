import type { MajicoJobData } from "./client";
export type StudioRailQueueWaitResult = {
    ok: true;
    returnvalue: unknown;
} | {
    ok: false;
    reason: "queue_unavailable" | "timeout" | "failed";
    error?: string;
};
/**
 * Enqueues a Studio rail BullMQ job and blocks until the worker finishes or `timeoutMs` elapses.
 * Uses `attempts: 1` so LLM failures are not retried as duplicate billable calls.
 *
 * @param data - Same shape as other `MajicoJobData` jobs; `jobId` must be unique (e.g. UUID).
 * @param timeoutMs - Passed to BullMQ `waitUntilFinished` (TTL).
 */
export declare function enqueueStudioRailJobAndWait(data: MajicoJobData, timeoutMs: number): Promise<StudioRailQueueWaitResult>;
