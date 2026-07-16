import type { WorkerHandlerContext } from "../worker-context";
/**
 * Handles `gtm_strategy` and `gtm_jtbd_regen` worker jobs.
 */
export declare function processGtmStrategyJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
