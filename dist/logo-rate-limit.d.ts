export declare function setEnqueueLogoRateLimited(fn: <T>(task: () => Promise<T>) => Promise<T>): void;
export declare function enqueueLogoRateLimitedTask<T>(fn: () => Promise<T>): Promise<T>;
