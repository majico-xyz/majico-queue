export async function processStudioDesignMdJob(ctx) {
    const { supabase: supabaseClient, projectId, jobId, dbJobId, payload } = ctx;
    const supabase = supabaseClient;
    const dmPayload = (payload ?? {});
    const sourceFlowId = typeof dmPayload.sourceFlowId === "string" &&
        dmPayload.sourceFlowId.trim().length > 0
        ? dmPayload.sourceFlowId.trim()
        : null;
    console.log("[Worker][StudioDesignMd] start", {
        jobId,
        projectId,
        dbJobId,
        sourceFlowId,
    });
    const { data: projectRow } = await supabase
        .from("projects")
        .select("*")
        .eq("id", projectId)
        .maybeSingle();
    if (!projectRow) {
        throw new Error("Project not found for studio_design_md");
    }
    const { data: briefRows } = await supabase
        .from("briefs")
        .select("product_name, raw")
        .eq("project_id", projectId)
        .order("created_at", { ascending: false })
        .limit(1);
    const productName = briefRows?.[0]
        ?.product_name ?? "Brand";
    const { resolveStudioOperatingMode } = await import("@/lib/studio/studio-operating-mode");
    const operatingMode = resolveStudioOperatingMode({
        studioGuidance: projectRow
            .studio_guidance,
        briefRaw: briefRows?.[0]?.raw,
    });
    const { generateDesignMarkdown } = await import("@/lib/design-md-generate");
    const { verifyDesignMarkdownStructure } = await import("@/lib/design-md-verify");
    const generation = await generateDesignMarkdown({
        productName,
        projectId,
        project: projectRow,
        operatingMode,
    });
    const markdown = generation.markdown;
    const verification = verifyDesignMarkdownStructure(markdown);
    if (!verification.ok) {
        throw new Error(`DESIGN.md verification failed: sections=${verification.missingSections.join(",")}; metadata=${verification.missingMetadata.join(",")}`);
    }
    const result = {
        ok: true,
        markdown,
        sourceFlowId,
        markdownBytes: Buffer.byteLength(markdown, "utf8"),
        llmCalls: generation.llmCalls,
        scaffoldFallbacks: generation.scaffoldFallbacks,
        contentDepthOk: generation.contentDepthOk,
        thinSections: generation.thinSections,
        enrichedSections: generation.sections
            .filter((section) => section.source === "llm")
            .map((section) => section.sectionId),
    };
    console.log("[Worker][StudioDesignMd] done", {
        jobId,
        projectId,
        sourceFlowId,
        markdownBytes: result.markdownBytes,
        llmCalls: result.llmCalls,
        scaffoldFallbacks: result.scaffoldFallbacks,
        contentDepthOk: result.contentDepthOk,
        thinSections: result.thinSections,
    });
    return result;
}
