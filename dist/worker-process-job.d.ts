import type { MajicoJobData } from "@queue/client";
/**
 * Process a single job. Jobs are only enqueued by our API after user auth (e.g. POST /api/briefs,
 * POST /api/jobs). So the worker only sees job IDs that were already authorized; Redis must be
 * internal (not public) so only our app can enqueue. No user session here—trusted server process.
 */
export declare function processJob(data: MajicoJobData): Promise<Record<string, unknown>>;
