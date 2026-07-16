export declare function shouldReenqueueOrphanedBullJob(state: string | null | undefined): boolean;
/**
 * Re-enqueue DB rows stuck in `pending`/`queued` when BullMQ lost the job
 * (Redis restart, worker crash before pickup, etc.).
 */
export declare function reconcileOrphanedPendingJobs(args?: {
    limit?: number;
}): Promise<{
    scanned: number;
    reenqueued: number;
}>;
