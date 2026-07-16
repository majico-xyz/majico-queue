import type { MajicoJobData } from "@queue/client";
/**
 * Builds normalized runtime metadata for job analytics rows.
 */
export declare function buildJobRuntimeEventMetadata(args: {
    bullJobId: string | null;
    attemptsMade: number | null;
    payload: MajicoJobData["payload"] | undefined;
}): Record<string, unknown>;
