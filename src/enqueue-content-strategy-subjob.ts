import type { MajicoJobData } from "./client";
import { resolveGetQueue } from "./queue-client-export-resolver";

export type EnqueueContentStrategySubJobArgs = {
  /**
   * The result of `await import("@queue/client")`.
   * Passed in so we can resolve exports safely in the worker runtime.
   */
  queueClientModule: unknown;
  projectId: string;
  parentJobId: string;
  focus?: string;
  gtmContext?: unknown;
  sourceFlowId?: string;
  sourceParentId?: string;
  /**
   * Test seam; defaults to `crypto.randomUUID()` in the worker runtime.
   */
  jobIdFactory?: () => string;
};

/**
 * Enqueue the `content_strategy` BullMQ sub-job for the content topic pipeline.
 *
 * We enqueue directly via the resolved queue instance (rather than `enqueueJob`)
 * to avoid ESM/CJS interop issues where `enqueueJob` might not be bound
 * correctly in some worker runtimes.
 */
export async function enqueueContentStrategySubJob(
  args: EnqueueContentStrategySubJobArgs
): Promise<string | null> {
  const getQueue = resolveGetQueue(args.queueClientModule);
  const q = getQueue();

  if (!q) {
    throw new Error("Queue not available to enqueue content_strategy");
  }

  const jobId = args.jobIdFactory ? args.jobIdFactory() : crypto.randomUUID();

  const data: MajicoJobData = {
    jobId,
    projectId: args.projectId,
    type: "content_strategy",
    payload: {
      parentJobId: args.parentJobId,
      focus: args.focus,
      gtmContext: args.gtmContext,
      sourceFlowId: args.sourceFlowId,
      sourceParentId: args.sourceParentId,
    } as Record<string, unknown>,
  };

  const job = await q.add(data.type, data, { jobId: data.jobId });
  return job.id ?? null;
}
