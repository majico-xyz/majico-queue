type IteratePayload = {
    accentNudge?: string;
    sourceFlowId?: string | null;
};
export declare function processIteratePaletteJob(projectId: string, payload?: IteratePayload): Promise<{
    ok: boolean;
    compileJobId: string | null;
}>;
export {};
