import type { JobType } from "@/lib/db/types";
/**
 * Bull job `returnvalue` shape for Studio rail routes that await the worker in-process.
 */
export type StudioRailWorkerReturnValue = {
    studioRailResponse: {
        status: number;
        body: Record<string, unknown>;
    };
};
/**
 * Runs OpenAI / market-scan work for Studio rail Bull jobs (`studio_rail_*`).
 * Returns an HTTP-shaped envelope consumed by routes after `waitUntilFinished`.
 *
 * @param jobId - Bull `MajicoJobData.jobId` (usage context).
 * @param projectId - Project scope for usage + RLS-aligned attribution.
 * @param type - One of the `studio_rail_*` job types.
 * @param payload - Serialized, JSON-safe fields from the API route.
 */
export declare function processStudioRailSyncJob(args: {
    jobId: string;
    projectId: string;
    type: JobType;
    payload: Record<string, unknown> | undefined;
}): Promise<StudioRailWorkerReturnValue>;
