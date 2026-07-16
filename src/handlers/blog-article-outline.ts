import { isBlogArticleType } from "@/lib/blog/article-type-templates";
import { upsertProjectBlogDraft } from "@/lib/blog/draft-posts";
import { runBlogOutlinePhase } from "@/lib/blog/generate/outline-phase";
import {
  buildBlogResearchContext,
  inferVerticalFromPillar,
  loadProjectBlogContextRow,
} from "@/lib/blog/project-research-context";
import {
  resolveBlogConceptPillar,
  resolveBlogConceptTitle,
} from "@/lib/blog/normalize-blog-concept";
import type {
  BlogArticleType,
  BlogConcept,
  ResearchDossier,
} from "@/lib/blog/types";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import type { WorkerHandlerContext } from "../worker-context";

function slugFromTitle(title: string, conceptId: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 80) || `article-${conceptId.slice(0, 8)}`
  );
}

/**
 * Worker handler: LLM whole-article outline from concept + research dossier.
 */
export async function processBlogArticleOutlineJob(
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

  const concept =
    payload &&
    typeof payload === "object" &&
    typeof (payload as { concept?: unknown }).concept === "object" &&
    (payload as { concept: { id?: unknown } }).concept !== null
      ? ((payload as { concept: BlogConcept }).concept as BlogConcept)
      : null;
  const dossier =
    payload &&
    typeof payload === "object" &&
    typeof (payload as { dossier?: unknown }).dossier === "object" &&
    (payload as { dossier: { conceptId?: unknown } }).dossier !== null
      ? ((payload as { dossier: ResearchDossier }).dossier as ResearchDossier)
      : null;

  if (!concept?.id || !concept.primaryKeyword || !concept.question) {
    throw new Error(
      "blog_article_outline requires payload.concept with id, question, primaryKeyword"
    );
  }
  if (!dossier?.conceptId || dossier.conceptId !== concept.id) {
    throw new Error(
      "blog_article_outline requires payload.dossier matching concept.id"
    );
  }

  const articleTypeRaw = (payload as { articleType?: unknown } | undefined)
    ?.articleType;
  const articleType: BlogArticleType =
    typeof articleTypeRaw === "string" && isBlogArticleType(articleTypeRaw)
      ? articleTypeRaw
      : "explainer";
  const postId =
    typeof (payload as { postId?: unknown } | undefined)?.postId === "string"
      ? String((payload as { postId: string }).postId)
      : undefined;

  console.log("[Worker][BlogArticleOutline] Starting", {
    projectId,
    conceptId: concept.id,
    postId: postId ?? null,
    mockMode,
  });

  const supabase = supabaseClient as any;
  const row = await loadProjectBlogContextRow(supabase, projectId);
  if (!row) {
    throw new Error("Project not found");
  }

  const context = buildBlogResearchContext(row, {
    articleType,
    vertical: inferVerticalFromPillar(resolveBlogConceptPillar(concept)),
  });

  const apiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
  if (!mockMode && !apiKey) {
    throw new Error("OPENAI_API_KEY not configured");
  }

  const outline = mockMode
    ? await runBlogOutlinePhase({
        concept,
        context,
        dossier,
        articleType,
        apiKey: apiKey || "mock-key",
      })
    : await runWithUsageContext(
        {
          projectId,
          jobId,
          userId,
          step: "content",
          substep: "blog_article_outline",
        },
        () =>
          runBlogOutlinePhase({
            concept,
            context,
            dossier,
            articleType,
            apiKey,
          })
      );

  const post = await upsertProjectBlogDraft(supabase, projectId, {
    postId,
    slug: slugFromTitle(resolveBlogConceptTitle(concept), concept.id),
    title: outline.workingTitle,
    description: outline.description,
    primary_keyword: outline.primaryKeyword,
    pillar: outline.pillar,
    intent: concept.intent,
    article_type: articleType,
    vertical: outline.vertical,
    icp_segment: outline.icpSegment,
    research_dossier: dossier,
    outline,
    generation_status: "outlining",
  });

  console.log("[Worker][BlogArticleOutline] Done", {
    projectId,
    postId: post.id,
    sectionCount: outline.sections.length,
    mockMode,
  });

  return {
    postId: post.id,
    generation_status: "outlining",
    outline,
    mock: mockMode || undefined,
  };
}
