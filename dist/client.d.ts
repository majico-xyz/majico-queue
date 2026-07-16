import { Queue } from "bullmq";
import type { JobType } from "@/lib/db/types";
export declare const majicoQueueName = "majico-jobs";
export interface MajicoJobData {
    jobId: string;
    projectId: string;
    type: JobType;
    payload?: Record<string, unknown>;
}
export declare function getQueue(): Queue<MajicoJobData> | null;
export declare function enqueueJob(data: MajicoJobData): Promise<string | null>;
export declare function cancelEnqueuedJob(jobId: string): Promise<{
    removed: boolean;
    state: string | null;
}>;
