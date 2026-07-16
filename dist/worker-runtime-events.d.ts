type JobRuntimeEventName = "active" | "completed" | "failed";
/**
 * Persist job lifecycle analytics rows for all flow steps.
 */
export declare function persistJobRuntimeEvent(args: {
    eventName: JobRuntimeEventName;
    jobId?: string;
    projectId?: string;
    jobType?: string;
    status: string;
    error?: string | null;
    metadata?: Record<string, unknown>;
}): Promise<void>;
export {};
