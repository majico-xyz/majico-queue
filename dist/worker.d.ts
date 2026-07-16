import { Worker } from "bullmq";
import type { MajicoJobData } from "@queue/client";
export declare function startWorker(): Worker<MajicoJobData, unknown>;
