import type { WorkerHandlerContext } from "../worker-context";

export async function processStudioBrandMdJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const { supabase: supabaseClient, projectId, jobId, dbJobId, payload } = ctx;
  const supabase = supabaseClient as any;
  const bmPayload = (payload ?? {}) as {
    sourceFlowId?: string | null;
  };
  const sourceFlowId =
    typeof bmPayload.sourceFlowId === "string" &&
    bmPayload.sourceFlowId.trim().length > 0
      ? bmPayload.sourceFlowId.trim()
      : null;
  console.log("[Worker][StudioBrandMd] start", {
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
    throw new Error("Project not found for studio_brand_md");
  }
  const { data: briefRows } = await supabase
    .from("briefs")
    .select("product_name, one_liner, audience, niche_keywords")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1);
  const brief = briefRows?.[0] as Record<string, unknown> | undefined;
  const productName = (brief?.product_name as string | undefined) ?? "Brand";

  const { generateBrandMarkdown } = await import("@/lib/brand-md-generate");
  const { verifyUserBrandMarkdownStructure } =
    await import("@/lib/brand-md-verify");

  const generation = await generateBrandMarkdown({
    productName,
    projectId,
    project: projectRow as Record<string, unknown>,
    brief: brief ?? null,
  });
  const markdown = generation.markdown;
  const verification = verifyUserBrandMarkdownStructure(markdown);
  if (!verification.ok) {
    throw new Error(
      `BRAND.md verification failed: sections=${verification.missingSections.join(",")}; metadata=${verification.missingMetadata.join(",")}`
    );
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
  console.log("[Worker][StudioBrandMd] done", {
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
