import type { WorkerHandlerContext } from "../worker-context";
/**
 * Handles `logo_lockups` worker jobs — builds SVG lockup grid after logo selection.
 */
export declare function processLogoLockupsJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
