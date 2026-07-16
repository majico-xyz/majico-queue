import type { WorkerHandlerContext } from "../worker-context";
/**

 * Handles `asset_harness` worker jobs — runs ResearchLayer + skill backend dispatch.

 */
export declare function processAssetHarnessJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
