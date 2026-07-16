/**
 * Builds normalized runtime metadata for job analytics rows.
 */
export function buildJobRuntimeEventMetadata(args) {
    const payload = args.payload ?? {};
    const sourceFlowId = typeof payload.sourceFlowId === "string" && payload.sourceFlowId.trim()
        ? payload.sourceFlowId
        : null;
    const flowId = typeof payload.flowId === "string" && payload.flowId.trim()
        ? payload.flowId
        : null;
    return {
        bullJobId: args.bullJobId,
        attemptsMade: args.attemptsMade,
        sourceFlowId,
        flowId,
        flowContextKey: sourceFlowId ?? flowId ?? null,
    };
}
