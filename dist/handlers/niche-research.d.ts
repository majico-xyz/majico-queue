import type { WorkerHandlerContext } from "../worker-context";
/**
 * Handles `niche_research` and `brand_regen` worker jobs.
 */
export declare function processNicheResearchJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
