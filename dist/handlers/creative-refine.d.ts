type CreativeRefinePayload = {
    slotId?: string;
    prompt?: string;
    refinePrompt?: string;
};
export declare function processCreativeRefineJob(projectId: string, payload?: CreativeRefinePayload, jobId?: string): Promise<{
    ok: boolean;
    asset: {
        slotId: string;
        url: string;
    } | null;
}>;
export {};
