import type { GitProviderId } from "@/lib/git-providers/types";
import type { WorkerHandlerContext } from "../worker-context";
export type RepoImportPayload = {
    provider: GitProviderId;
    owner: string;
    repo: string;
    ref?: string;
    userId: string;
};
export declare function processRepoImportJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
