type CreativeSlot = {
    slotId: string;
    prompt?: string;
    mediaType?: "image" | "video";
};
type CreativeBatchPayload = {
    slots?: CreativeSlot[];
    sourceJobId?: string;
};
export declare function processCreativeBatchJob(projectId: string, payload?: CreativeBatchPayload, jobId?: string): Promise<{
    ok: boolean;
    assets: Array<{
        slotId: string;
        url: string;
    }>;
}>;
export {};
