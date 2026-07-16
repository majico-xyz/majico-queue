import type { WorkerHandlerContext } from "../worker-context";
/**
 * Handles `guidelines` worker jobs.
 */
export declare function processGuidelinesJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
