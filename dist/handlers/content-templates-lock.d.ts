/**
 * Run fn with a per-project Redis lock so only one content_templates merge runs at a time.
 * If Redis is unavailable, runs fn without the lock (best-effort).
 */
export declare function withContentTemplatesMergeLock(projectId: string, fn: () => Promise<void>): Promise<void>;
