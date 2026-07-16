/**
 * Optional file logging for the worker. When enabled, worker stdout/stderr are
 * also written to a log file with human-readable timestamps for debugging.
 */
/**
 * Start writing worker logs to logs/worker.log with a timestamp prefix on each line.
 * Call once when the worker starts (e.g. in startWorker()). Logs continue to go to stdout/stderr.
 */
export declare function setupWorkerLogging(): void;
