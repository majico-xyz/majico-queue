export type ReleaseStaleActiveBullJobResult = {
    jobId: string;
    released: boolean;
    reenqueued: boolean;
    previousState: string | null;
    reason?: string;
};
/**
 * Clears a BullMQ active lock left by a dead worker, removes the queue entry,
 * and optionally resets the DB row + re-enqueues.
 */
export declare function releaseStaleActiveBullJob(args: {
    jobId: string;
    reenqueue?: boolean;
    resetDbStatus?: "pending" | "failed";
    dbError?: string;
}): Promise<ReleaseStaleActiveBullJobResult>;
/**
 * Releases BullMQ active locks for DB `processing` rows that have not updated
 * recently (worker crash / lock renewal failure).
 */
export declare function reconcileStaleActiveBullJobs(args?: {
    staleMs?: number;
    limit?: number;
}): Promise<{
    scanned: number;
    released: number;
}>;
export declare function parseLockRenewalFailedJobId(error: unknown): string | null;
