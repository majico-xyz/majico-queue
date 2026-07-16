import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildMockTopicResearch } from "@/lib/ai/mock-engine/builders";
import { enqueueContentStrategySubJob } from "../enqueue-content-strategy-subjob";
export async function processContentTopicResearchJob(ctx) {
    const { supabase: supabaseClient, mockMode, mockContext, projectId, jobId, dbJobId, userId, payload, } = ctx;
    const supabase = supabaseClient;
    let result;
    if (mockMode) {
        const topicResearch = buildMockTopicResearch(mockContext);
        const { data: project } = await supabase
            .from("projects")
            .select("content_strategy_snapshot")
            .eq("id", projectId)
            .maybeSingle();
        const existing = project?.content_strategy_snapshot ?? {};
        await supabase
            .from("projects")
            .update({
            content_strategy_snapshot: {
                ...existing,
                topicResearchSummary: topicResearch.summary,
                topicResearchTopics: topicResearch.topics,
            },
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
    }
    else {
        const { runTopicResearch } = await import("@/lib/content-plan/topic-research");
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
        const productName = briefs?.[0]?.product_name ??
            "Brand";
        const nicheKeywords = briefs?.[0]
            ?.niche_keywords ?? [];
        const gtmBlueprint = project
            ?.gtm_blueprint;
        if (!gtmBlueprint) {
            throw new Error("content_topic_research requires GTM blueprint");
        }
        console.log("[Worker][ContentTopicResearch] Running topic research (targetMarket + positioning + nicheKeywords)");
        const topCompetitors = project
            ?.top_competitors;
        const competitorNames = Array.isArray(topCompetitors)
            ? topCompetitors
                .map((c) => typeof c === "string" ? c : c?.name)
                .filter((n) => typeof n === "string" && n.length > 0)
            : [];
        const tr = await runWithUsageContext({
            projectId,
            jobId,
            userId,
            step: "content",
            substep: "content_topic_research",
        }, () => runTopicResearch(gtmBlueprint.targetMarket ?? "", gtmBlueprint.positioning ?? "", nicheKeywords, { productName, competitors: competitorNames }));
        const topicResearch = tr.summary;
        const topicResearchTopics = tr.topics ?? [];
        console.log(`[Worker][ContentTopicResearch] Done: ${topicResearchTopics.length} topics`);
        const existing = project?.content_strategy_snapshot ?? {};
        await supabase
            .from("projects")
            .update({
            content_strategy_snapshot: {
                ...existing,
                topicResearchSummary: topicResearch,
                topicResearchTopics,
            },
            updated_at: new Date().toISOString(),
        })
            .eq("id", projectId);
        await supabase
            .from("jobs")
            .update({ phase: 1, updated_at: new Date().toISOString() })
            .eq("id", dbJobId);
        const queueClientModule = await import("@queue/client");
        const focus = payload && typeof payload.focus === "string"
            ? String(payload.focus)
            : undefined;
        const gtmContext = payload &&
            typeof payload.gtmContext === "object"
            ? payload.gtmContext
            : undefined;
        const sourceFlowId = payload &&
            typeof payload.sourceFlowId ===
                "string" &&
            String(payload.sourceFlowId).trim().length >
                0
            ? String(payload.sourceFlowId).trim()
            : undefined;
        const sourceParentId = payload &&
            typeof payload.sourceParentId ===
                "string" &&
            String(payload.sourceParentId).trim()
                .length > 0
            ? String(payload.sourceParentId).trim()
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
