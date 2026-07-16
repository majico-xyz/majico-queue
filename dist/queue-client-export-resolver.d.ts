import type { Queue } from "bullmq";
import type { MajicoJobData } from "./client";
export type QueueClientExports = {
    getQueue: () => Queue<MajicoJobData> | null;
    enqueueJob: (data: MajicoJobData) => Promise<string | null>;
};
export declare function resolveGetQueue(mod: unknown): QueueClientExports["getQueue"];
export declare function resolveEnqueueJob(mod: unknown): QueueClientExports["enqueueJob"];
export declare function resolveQueueClientExports(mod: unknown): QueueClientExports;
