import { getProjectBlogDraft } from "@/lib/blog/draft-posts";
import { runBlogSectionPhase } from "@/lib/blog/generate/section-phase";
import { assertOutlineApproved } from "@/lib/blog/outline-gate";
import {
  buildBlogResearchContext,
  loadProjectBlogContextRow,
} from "@/lib/blog/project-research-context";
import type { BlogArticleOutline, BlogArticleSection } from "@/lib/blog/types";
import { BLOG_SCOPE_PROJECT } from "@/lib/blog/scope";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import type { WorkerHandlerContext } from "../worker-context";

function syncSections(
  outline: BlogArticleOutline,
  sectionId: string,
  update: Partial<BlogArticleSection>
): { outline: BlogArticleOutline; sections: BlogArticleSection[] } {
  const sections = outline.sections.map((s) =>
    s.id === sectionId ? { ...s, ...update } : s
  );
  return {
    outline: { ...outline, sections },
    sections,
  };
}

/**
 * Worker handler: draft one approved-outline section body.
 */
export async function processBlogArticleSectionJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const {
    supabase: supabaseClient,
    mockMode,
    projectId,
    jobId,
    userId,
    payload,
  } = ctx;

  const postId =
    typeof (payload as { postId?: unknown } | undefined)?.postId === "string"
      ? String((payload as { postId: string }).postId).trim()
      : "";
  const sectionId =
    typeof (payload as { sectionId?: unknown } | undefined)?.sectionId ===
    "string"
      ? String((payload as { sectionId: string }).sectionId).trim()
      : "";
  const approve =
    (payload as { approve?: unknown } | undefined)?.approve === true;

  if (!postId || !sectionId) {
    throw new Error(
      "blog_article_section requires payload.postId and payload.sectionId"
    );
  }

  console.log("[Worker][BlogArticleSection] Starting", {
    projectId,
    postId,
    sectionId,
    approve,
    mockMode,
  });

  const supabase = supabaseClient as any;
  const post = await getProjectBlogDraft(supabase, projectId, postId);
  if (!post?.outline) {
    throw new Error("Draft post with outline not found");
  }

  assertOutlineApproved(post.outline);

  const sectionIndex = post.outline.sections.findIndex(
    (s) => s.id === sectionId
  );
  if (sectionIndex < 0) {
    throw new Error("Section not found");
  }

  const section = post.outline.sections[sectionIndex]!;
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
    : await runWithUsageContext(
        {
          projectId,
          jobId,
          userId,
          step: "content",
          substep: "blog_article_section",
        },
        () =>
          runBlogSectionPhase({
            outline: post.outline!,
            section,
            sectionIndex,
            context,
            dossier: post.research_dossier ?? null,
            priorSections,
            apiKey,
          })
      );

  const status = approve ? ("approved" as const) : ("draft" as const);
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
