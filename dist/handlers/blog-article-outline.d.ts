import type { WorkerHandlerContext } from "../worker-context";
/**
 * Worker handler: LLM whole-article outline from concept + research dossier.
 */
export declare function processBlogArticleOutlineJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
