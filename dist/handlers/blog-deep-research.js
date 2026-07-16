import { isBlogArticleType } from "@/lib/blog/article-type-templates";
import { upsertProjectBlogDraft } from "@/lib/blog/draft-posts";
import { normalizeBlogConceptForResearch, } from "@/lib/blog/normalize-blog-concept";
import { buildBlogResearchContext, inferVerticalFromPillar, loadProjectBlogContextRow, } from "@/lib/blog/project-research-context";
import { synthesizeBlogDossier } from "@/lib/blog/synthesize-dossier";
import { runWithUsageContext } from "@/lib/llm/usage.server";
function slugFromTitle(title, conceptId) {
    return (title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 80) || `article-${conceptId.slice(0, 8)}`);
}
export async function processBlogDeepResearchJob(ctx) {
    const { supabase: supabaseClient, mockMode, projectId, jobId, userId, payload, } = ctx;
    const supabase = supabaseClient;
    let result;
    const concept = payload &&
        typeof payload === "object" &&
        typeof payload.concept === "object" &&
        payload.concept !== null
        ? payload.concept
        : null;
    if (!concept?.id || !concept.primaryKeyword || !concept.question) {
        throw new Error("blog_deep_research requires payload.concept with id, question, primaryKeyword");
    }
    const articleTypeRaw = payload
        ?.articleType;
    const articleType = typeof articleTypeRaw === "string" && isBlogArticleType(articleTypeRaw)
        ? articleTypeRaw
        : undefined;
    const postId = typeof payload?.postId === "string"
        ? String(payload.postId)
        : undefined;
    console.log("[Worker][BlogDeepResearch] Starting", {
        projectId,
        conceptId: concept.id,
        postId: postId ?? null,
        mockMode,
    });
    const row = await loadProjectBlogContextRow(supabase, projectId);
    if (!row) {
        throw new Error("Project not found");
    }
    const context = buildBlogResearchContext(row, {
        articleType,
        vertical: inferVerticalFromPillar(concept.pillar ?? ""),
    });
    const normalizedConcept = normalizeBlogConceptForResearch(concept, context);
    const { runBlogDeepResearch } = await import("@/lib/search/klaut-research");
    const rawDossier = mockMode
        ? {
            conceptId: concept.id,
            queriesRun: [concept.primaryKeyword],
            sources: [
                {
                    title: "Mock research source",
                    url: "https://example.com/mock",
                    snippet: "Mock dossier for local development.",
                },
            ],
            serpGapNotes: "Mock SERP gap notes.",
            recommendedH2s: ["Overview", "Steps", "FAQ"],
            factsToCite: [],
            competitorSummary: "Mock competitor summary.",
            researchedAt: new Date().toISOString(),
        }
        : await runWithUsageContext({
            projectId,
            jobId,
            userId,
            step: "content",
            substep: "blog_deep_research",
        }, () => runBlogDeepResearch(normalizedConcept));
    const apiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
    if (!mockMode && !apiKey) {
        throw new Error("OPENAI_API_KEY not configured");
    }
    const dossier = mockMode
        ? await synthesizeBlogDossier(normalizedConcept, context, rawDossier, apiKey || "mock-key")
        : await runWithUsageContext({
            projectId,
            jobId,
            userId,
            step: "content",
            substep: "blog_dossier_synthesize",
        }, () => synthesizeBlogDossier(normalizedConcept, context, rawDossier, apiKey));
    const { data: project } = await supabase
        .from("projects")
        .select("content_strategy_snapshot")
        .eq("id", projectId)
        .maybeSingle();
    const existing = project?.content_strategy_snapshot ?? {};
    const prior = Array.isArray(existing.blogResearchDossiers)
        ? existing.blogResearchDossiers
        : [];
    const filtered = prior.filter((d) => typeof d === "object" &&
        d !== null &&
        d.conceptId !== normalizedConcept.id);
    await supabase
        .from("projects")
        .update({
        content_strategy_snapshot: {
            ...existing,
            blogResearchDossiers: [...filtered, dossier],
        },
        updated_at: new Date().toISOString(),
    })
        .eq("id", projectId);
    const post = await upsertProjectBlogDraft(supabase, projectId, {
        postId,
        slug: slugFromTitle(normalizedConcept.workingTitle, normalizedConcept.id),
        title: normalizedConcept.workingTitle,
        description: normalizedConcept.question.slice(0, 160),
        primary_keyword: normalizedConcept.primaryKeyword,
        pillar: normalizedConcept.pillar,
        intent: normalizedConcept.intent,
        article_type: articleType ?? "explainer",
        vertical: context.vertical ?? null,
        icp_segment: context.icpSegment,
        research_dossier: dossier,
        generation_status: "researching",
    });
    console.log(`[Worker][BlogDeepResearch] Done concept=${concept.id} postId=${post.id} sources=${dossier.sources?.length ?? 0}`);
    result = {
        conceptId: concept.id,
        postId: post.id,
        sources: dossier.sources?.length ?? 0,
        mock: mockMode || undefined,
    };
    return result;
}
