import type { GitProviderId } from "@/lib/git-providers/types";
import type { WorkerHandlerContext } from "../worker-context";
export type GitPublishTarget = "new_repo" | "existing_repo" | "org_landing";
export type GitPublishPayload = {
    provider: GitProviderId;
    target: GitPublishTarget;
    userId: string;
    elementId?: string;
    html?: string;
    productName?: string;
    owner?: string;
    repo?: string;
    branch?: string;
    orgLandingPath?: string;
};
export declare function processGitPublishJob(ctx: WorkerHandlerContext): Promise<Record<string, unknown>>;
