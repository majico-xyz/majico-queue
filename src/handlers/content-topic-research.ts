import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildMockTopicResearch } from "@/lib/ai/mock-engine/builders";
import { enqueueContentStrategySubJob } from "../enqueue-content-strategy-subjob";
import type { WorkerHandlerContext } from "../worker-context";
export async function processContentTopicResearchJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const {
    supabase: supabaseClient,
    mockMode,
    mockContext,
    projectId,
    jobId,
    dbJobId,
    userId,
    payload,
  } = ctx;
  const supabase = supabaseClient as any;
  let result: Record<string, unknown>;
  if (mockMode) {
    const topicResearch = buildMockTopicResearch(mockContext);
    const { data: project } = await supabase
      .from("projects")
      .select("content_strategy_snapshot")
      .eq("id", projectId)
      .maybeSingle();
    const existing =
      (
        project as {
          content_strategy_snapshot?: Record<string, unknown> | null;
        }
      )?.content_strategy_snapshot ?? {};
    await supabase
      .from("projects")
      .update({
        content_strategy_snapshot: {
          ...existing,
          topicResearchSummary: topicResearch.summary,
          topicResearchTopics: topicResearch.topics,
        } as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    await supabase
      .from("jobs")
      .update({ phase: 1, updated_at: new Date().toISOString() })
      .eq("id", dbJobId);
    const strategyBullJobId = await enqueueContentStrategySubJob({
      queueClientModule: await import("@queue/client"),
      projectId,
      parentJobId: dbJobId,
    });
    if (!strategyBullJobId) {
      throw new Error("Failed to enqueue content_strategy sub-job");
    }
    result = { chained: true, mock: true };
  } else {
    const { runTopicResearch } =
      await import("@/lib/content-plan/topic-research");
    const { data: project } = await supabase
      .from("projects")
      .select("content_strategy_snapshot, gtm_blueprint, top_competitors")
      .eq("id", projectId)
      .maybeSingle();
    const { data: briefs } = await supabase
      .from("briefs")
      .select("product_name, niche_keywords")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1);
    const productName =
      (briefs?.[0] as { product_name?: string } | undefined)?.product_name ??
      "Brand";
    const nicheKeywords =
      (briefs?.[0] as { niche_keywords?: string[] } | undefined)
        ?.niche_keywords ?? [];
    const gtmBlueprint = (project as { gtm_blueprint?: any } | null)
      ?.gtm_blueprint;
    if (!gtmBlueprint) {
      throw new Error("content_topic_research requires GTM blueprint");
    }
    console.log(
      "[Worker][ContentTopicResearch] Running topic research (targetMarket + positioning + nicheKeywords)"
    );
    const topCompetitors = (project as { top_competitors?: unknown })
      ?.top_competitors;
    const competitorNames = Array.isArray(topCompetitors)
      ? (topCompetitors as unknown[])
          .map((c) =>
            typeof c === "string" ? c : (c as { name?: string })?.name
          )
          .filter((n): n is string => typeof n === "string" && n.length > 0)
      : [];
    const tr = await runWithUsageContext(
      {
        projectId,
        jobId,
        userId,
        step: "content",
        substep: "content_topic_research",
      },
      () =>
        runTopicResearch(
          gtmBlueprint.targetMarket ?? "",
          gtmBlueprint.positioning ?? "",
          nicheKeywords,
          { productName, competitors: competitorNames }
        )
    );
    const topicResearch = tr.summary;
    const topicResearchTopics = tr.topics ?? [];
    console.log(
      `[Worker][ContentTopicResearch] Done: ${topicResearchTopics.length} topics`
    );
    const existing =
      (
        project as {
          content_strategy_snapshot?: Record<string, unknown> | null;
        }
      )?.content_strategy_snapshot ?? {};
    await supabase
      .from("projects")
      .update({
        content_strategy_snapshot: {
          ...existing,
          topicResearchSummary: topicResearch,
          topicResearchTopics,
        } as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    await supabase
      .from("jobs")
      .update({ phase: 1, updated_at: new Date().toISOString() })
      .eq("id", dbJobId);
    const queueClientModule = await import("@queue/client");
    const focus =
      payload && typeof (payload as { focus?: unknown }).focus === "string"
        ? String((payload as { focus: string }).focus)
        : undefined;
    const gtmContext =
      payload &&
      typeof (payload as { gtmContext?: unknown }).gtmContext === "object"
        ? (payload as { gtmContext: unknown }).gtmContext
        : undefined;
    const sourceFlowId =
      payload &&
      typeof (payload as { sourceFlowId?: unknown }).sourceFlowId ===
        "string" &&
      String((payload as { sourceFlowId: string }).sourceFlowId).trim().length >
        0
        ? String((payload as { sourceFlowId: string }).sourceFlowId).trim()
        : undefined;
    const sourceParentId =
      payload &&
      typeof (payload as { sourceParentId?: unknown }).sourceParentId ===
        "string" &&
      String((payload as { sourceParentId: string }).sourceParentId).trim()
        .length > 0
        ? String((payload as { sourceParentId: string }).sourceParentId).trim()
        : undefined;
    const strategyBullJobId = await enqueueContentStrategySubJob({
      queueClientModule,
      projectId,
      parentJobId: dbJobId,
      focus,
      gtmContext,
      sourceFlowId,
      sourceParentId,
    });
    if (!strategyBullJobId) {
      throw new Error("Failed to enqueue content_strategy sub-job");
    }
    console.log("[Worker][ContentTopicResearch] Enqueued content_strategy", {
      parentJobId: dbJobId,
      strategyBullJobId,
    });
    result = { chained: true };
  }
  return result;
}
