export declare function parseTimeoutWithFloor(rawValue: string | undefined, fallbackMs: number, minMs: number): number;
export declare const CONTENT_PLAN_TIMEOUT_MS: number;
export declare const CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS: number;
export declare function withTimeout<T>(task: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T>;
