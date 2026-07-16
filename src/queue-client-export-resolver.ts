import type { Queue } from "bullmq";
import type { MajicoJobData } from "./client";

export type QueueClientExports = {
  getQueue: () => Queue<MajicoJobData> | null;
  enqueueJob: (data: MajicoJobData) => Promise<string | null>;
};

/**
 * Resolves `getQueue` / `enqueueJob` from `@queue/client` regardless of whether the
 * runtime import returns named exports or a default-wrapped module.
 *
 * This prevents worker crashes caused by interop differences between ESM/CJS
 * environments when using dynamic `import("@queue/client")`.
 */
function describeQueueClientShape(mod: unknown): string {
  const m = mod as any;
  const namedGetQueueType = typeof m?.getQueue;
  const namedEnqueueJobType = typeof m?.enqueueJob;
  const defaultGetQueueType = typeof m?.default?.getQueue;
  const defaultEnqueueJobType = typeof m?.default?.enqueueJob;
  return `module.getQueue=${namedGetQueueType}; module.enqueueJob=${namedEnqueueJobType}; module.default.getQueue=${defaultGetQueueType}; module.default.enqueueJob=${defaultEnqueueJobType}`;
}

function unwrapDefaultChain(mod: unknown, maxDepth: number): unknown[] {
  const out: unknown[] = [];
  let cur: unknown = mod;
  for (let i = 0; i <= maxDepth; i++) {
    out.push(cur);
    const next = (cur as any)?.default;
    if (!next || typeof next !== "object") break;
    cur = next;
  }
  return out;
}

function resolveCallableExport<TCallable extends (...args: any[]) => any>(
  mod: unknown,
  exportName: "getQueue" | "enqueueJob"
): TCallable | null {
  const candidates = unwrapDefaultChain(mod, 5);

  for (const c of candidates) {
    const maybe = (c as any)?.[exportName];
    if (typeof maybe === "function") return maybe as TCallable;
  }

  return null;
}

export function resolveGetQueue(mod: unknown): QueueClientExports["getQueue"] {
  const getQueue = resolveCallableExport<QueueClientExports["getQueue"]>(
    mod,
    "getQueue"
  );

  if (!getQueue) {
    throw new Error(
      "[Queue] Unable to resolve getQueue from @queue/client import. " +
        describeQueueClientShape(mod)
    );
  }

  return getQueue;
}

export function resolveEnqueueJob(
  mod: unknown
): QueueClientExports["enqueueJob"] {
  const enqueueJob = resolveCallableExport<QueueClientExports["enqueueJob"]>(
    mod,
    "enqueueJob"
  );

  if (!enqueueJob) {
    throw new Error(
      "[Queue] Unable to resolve enqueueJob from @queue/client import. " +
        describeQueueClientShape(mod)
    );
  }

  return enqueueJob;
}

export function resolveQueueClientExports(mod: unknown): QueueClientExports {
  const getQueue = resolveGetQueue(mod);
  const enqueueJob = resolveEnqueueJob(mod);
  return { getQueue, enqueueJob };
}
