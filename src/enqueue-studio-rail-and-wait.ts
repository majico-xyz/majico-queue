import { QueueEvents } from "bullmq";
import type { MajicoJobData } from "./client";
import { getQueue, majicoQueueName } from "./client";
import { bullMqConnection } from "./bull-connection";

export type StudioRailQueueWaitResult =
  | { ok: true; returnvalue: unknown }
  | {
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
export async function enqueueStudioRailJobAndWait(
  data: MajicoJobData,
  timeoutMs: number
): Promise<StudioRailQueueWaitResult> {
  const q = getQueue();
  if (!q) return { ok: false, reason: "queue_unavailable" };

  const queueEvents = new QueueEvents(majicoQueueName, {
    connection: bullMqConnection,
  });
  try {
    await queueEvents.waitUntilReady();
    const job = await q.add(data.type, data, {
      jobId: data.jobId,
      attempts: 1,
      removeOnComplete: { count: 500 },
      removeOnFail: false,
    });
    const returnvalue = await job.waitUntilFinished(queueEvents, timeoutMs);
    return { ok: true, returnvalue };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    if (
      lower.includes("timed out") ||
      lower.includes("timeout") ||
      lower.includes("time out")
    ) {
      return { ok: false, reason: "timeout", error: msg };
    }
    return { ok: false, reason: "failed", error: msg };
  } finally {
    await queueEvents.close();
  }
}
