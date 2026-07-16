import { getProjectBlogDraft } from "@/lib/blog/draft-posts";
import { runBlogSectionPhase } from "@/lib/blog/generate/section-phase";
import { assertOutlineApproved } from "@/lib/blog/outline-gate";
import { buildBlogResearchContext, loadProjectBlogContextRow, } from "@/lib/blog/project-research-context";
import { BLOG_SCOPE_PROJECT } from "@/lib/blog/scope";
import { runWithUsageContext } from "@/lib/llm/usage.server";
function syncSections(outline, sectionId, update) {
    const sections = outline.sections.map((s) => s.id === sectionId ? { ...s, ...update } : s);
    return {
        outline: { ...outline, sections },
        sections,
    };
}
/**
 * Worker handler: draft one approved-outline section body.
 */
export async function processBlogArticleSectionJob(ctx) {
    const { supabase: supabaseClient, mockMode, projectId, jobId, userId, payload, } = ctx;
    const postId = typeof payload?.postId === "string"
        ? String(payload.postId).trim()
        : "";
    const sectionId = typeof payload?.sectionId ===
        "string"
        ? String(payload.sectionId).trim()
        : "";
    const approve = payload?.approve === true;
    if (!postId || !sectionId) {
        throw new Error("blog_article_section requires payload.postId and payload.sectionId");
    }
    console.log("[Worker][BlogArticleSection] Starting", {
        projectId,
        postId,
        sectionId,
        approve,
        mockMode,
    });
    const supabase = supabaseClient;
    const post = await getProjectBlogDraft(supabase, projectId, postId);
    if (!post?.outline) {
        throw new Error("Draft post with outline not found");
    }
    assertOutlineApproved(post.outline);
    const sectionIndex = post.outline.sections.findIndex((s) => s.id === sectionId);
    if (sectionIndex < 0) {
        throw new Error("Section not found");
    }
    const section = post.outline.sections[sectionIndex];
    const priorSections = post.outline.sections.slice(0, sectionIndex);
    const row = await loadProjectBlogContextRow(supabase, projectId);
    if (!row) {
        throw new Error("Project not found");
    }
    const context = buildBlogResearchContext(row, {
        articleType: post.outline.articleType,
        vertical: post.outline.vertical,
    });
    const apiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
    if (!mockMode && !apiKey) {
        throw new Error("OPENAI_API_KEY not configured");
    }
    const draftResult = mockMode
        ? await runBlogSectionPhase({
            outline: post.outline,
            section,
            sectionIndex,
            context,
            dossier: post.research_dossier ?? null,
            priorSections,
            apiKey: apiKey || "mock-key",
        })
        : await runWithUsageContext({
            projectId,
            jobId,
            userId,
            step: "content",
            substep: "blog_article_section",
        }, () => runBlogSectionPhase({
            outline: post.outline,
            section,
            sectionIndex,
            context,
            dossier: post.research_dossier ?? null,
            priorSections,
            apiKey,
        }));
    const status = approve ? "approved" : "draft";
    const synced = syncSections(post.outline, sectionId, {
        bodyMd: draftResult.bodyMd,
        status,
    });
    const { error } = await supabase
        .from("blog_posts")
        .update({
        outline: synced.outline,
        sections: synced.sections,
        generation_status: "drafting",
        updated_at: new Date().toISOString(),
    })
        .eq("id", postId)
        .eq("project_id", projectId)
        .eq("scope", BLOG_SCOPE_PROJECT);
    if (error) {
        throw new Error(error.message);
    }
    const updatedSection = synced.sections.find((s) => s.id === sectionId);
    console.log("[Worker][BlogArticleSection] Done", {
        projectId,
        postId,
        sectionId,
        mockMode,
    });
    return {
        postId,
        sectionId,
        section: updatedSection,
        generation_status: "drafting",
        mock: mockMode || undefined,
    };
}
