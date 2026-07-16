import { enqueueJob } from "@queue/client";
async function insertAndEnqueue(supabase, projectId, type, payload) {
    const { data: jobRow, error } = await supabase
        .from("jobs")
        .insert({
        project_id: projectId,
        type,
        status: "pending",
        result: null,
        error: null,
        payload: payload ?? null,
    })
        .select("id")
        .single();
    if (error || !jobRow?.id) {
        console.error("[Queue] Failed to insert chained job", {
            type,
            projectId,
            error,
        });
        return null;
    }
    const bullId = await enqueueJob({
        jobId: jobRow.id,
        projectId,
        type,
        payload,
    });
    if (!bullId) {
        await supabase
            .from("jobs")
            .update({ status: "failed", error: "Failed to enqueue chained job" })
            .eq("id", jobRow.id);
        return null;
    }
    console.log("[Queue] Chained job enqueued", {
        type,
        projectId,
        jobId: jobRow.id,
    });
    return jobRow.id;
}
/** After guidelines: compile tokens (DESIGN.md follows compile completion). */
export async function enqueueDesignSystemChainAfterGuidelines(supabase, projectId, payload) {
    const chainPayload = {};
    const sourceFlowId = payload?.sourceFlowId;
    if (typeof sourceFlowId === "string" && sourceFlowId.trim()) {
        chainPayload.sourceFlowId = sourceFlowId.trim();
    }
    console.log("[Worker][Guidelines] step: compile_tokens enqueue");
    const compileJobId = await insertAndEnqueue(supabase, projectId, "compile_design_system", Object.keys(chainPayload).length > 0 ? chainPayload : undefined);
    return { compileJobId, designMdJobId: null };
}
/** After compile_design_system: enqueue DESIGN.md when a studio flow id is present. */
export async function enqueueStudioDesignMdAfterCompile(supabase, projectId, payload) {
    const sourceFlowId = payload?.sourceFlowId;
    if (typeof sourceFlowId !== "string" || !sourceFlowId.trim()) {
        return null;
    }
    return insertAndEnqueue(supabase, projectId, "studio_design_md", {
        sourceFlowId: sourceFlowId.trim(),
    });
}
/** After studio_design_md: enqueue BRAND.md when a studio flow id is present. */
export async function enqueueStudioBrandMdAfterDesignMd(supabase, projectId, payload) {
    const sourceFlowId = payload?.sourceFlowId;
    if (typeof sourceFlowId !== "string" || !sourceFlowId.trim()) {
        return null;
    }
    return insertAndEnqueue(supabase, projectId, "studio_brand_md", {
        sourceFlowId: sourceFlowId.trim(),
    });
}
