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
export declare function enqueueContentStrategySubJob(args: EnqueueContentStrategySubJobArgs): Promise<string | null>;
