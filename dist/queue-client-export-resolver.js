/**
 * Resolves `getQueue` / `enqueueJob` from `@queue/client` regardless of whether the
 * runtime import returns named exports or a default-wrapped module.
 *
 * This prevents worker crashes caused by interop differences between ESM/CJS
 * environments when using dynamic `import("@queue/client")`.
 */
function describeQueueClientShape(mod) {
    const m = mod;
    const namedGetQueueType = typeof m?.getQueue;
    const namedEnqueueJobType = typeof m?.enqueueJob;
    const defaultGetQueueType = typeof m?.default?.getQueue;
    const defaultEnqueueJobType = typeof m?.default?.enqueueJob;
    return `module.getQueue=${namedGetQueueType}; module.enqueueJob=${namedEnqueueJobType}; module.default.getQueue=${defaultGetQueueType}; module.default.enqueueJob=${defaultEnqueueJobType}`;
}
function unwrapDefaultChain(mod, maxDepth) {
    const out = [];
    let cur = mod;
    for (let i = 0; i <= maxDepth; i++) {
        out.push(cur);
        const next = cur?.default;
        if (!next || typeof next !== "object")
            break;
        cur = next;
    }
    return out;
}
function resolveCallableExport(mod, exportName) {
    const candidates = unwrapDefaultChain(mod, 5);
    for (const c of candidates) {
        const maybe = c?.[exportName];
        if (typeof maybe === "function")
            return maybe;
    }
    return null;
}
export function resolveGetQueue(mod) {
    const getQueue = resolveCallableExport(mod, "getQueue");
    if (!getQueue) {
        throw new Error("[Queue] Unable to resolve getQueue from @queue/client import. " +
            describeQueueClientShape(mod));
    }
    return getQueue;
}
export function resolveEnqueueJob(mod) {
    const enqueueJob = resolveCallableExport(mod, "enqueueJob");
    if (!enqueueJob) {
        throw new Error("[Queue] Unable to resolve enqueueJob from @queue/client import. " +
            describeQueueClientShape(mod));
    }
    return enqueueJob;
}
export function resolveQueueClientExports(mod) {
    const getQueue = resolveGetQueue(mod);
    const enqueueJob = resolveEnqueueJob(mod);
    return { getQueue, enqueueJob };
}
