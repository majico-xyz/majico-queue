import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerHandlerContext } from "@queue/worker-context";

vi.mock("@/lib/llm/usage.server", () => ({
  runWithUsageContext: async (_ctx: unknown, fn: () => Promise<unknown>) =>
    fn(),
}));

const concept = {
  id: "concept-1",
  workingTitle: "How to ship faster",
  question: "How do founders ship faster?",
  primaryKeyword: "ship faster",
  intent: "informational",
  pillar: "GTM",
  audience: "founders",
  whyNow: "AI tooling",
  status: "draft" as const,
};

const dossier = {
  conceptId: "concept-1",
  queriesRun: ["ship faster"],
  sources: [
    {
      title: "Source",
      url: "https://example.com/a",
      snippet: "snippet",
    },
  ],
  serpGapNotes: "gap",
  recommendedH2s: ["Overview", "Steps", "FAQ"],
  factsToCite: [],
  competitorSummary: "summary",
  researchedAt: new Date().toISOString(),
};

function createBlogWorkerSupabase() {
  const blogPostUpdates: Record<string, unknown>[] = [];
  const blogPostInserts: Record<string, unknown>[] = [];
  let postId = "post-1";

  const supabase = {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        update: (values: Record<string, unknown>) => {
          if (table === "blog_posts") blogPostUpdates.push(values);
          return chain;
        },
        insert: (values: Record<string, unknown>) => {
          if (table === "blog_posts") blogPostInserts.push(values);
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: postId,
                  scope: "project",
                  project_id: "proj-1",
                  slug: "how-to-ship-faster",
                  title: values.title,
                  description: values.description,
                  primary_keyword: values.primary_keyword,
                  body_md: "",
                  faq: [],
                  pillar: values.pillar,
                  intent: values.intent,
                  article_type: values.article_type,
                  vertical: values.vertical,
                  icp_segment: values.icp_segment ?? {},
                  outline: values.outline ?? null,
                  sections: values.sections ?? [],
                  research_dossier: values.research_dossier ?? null,
                  generation_status: values.generation_status,
                  status: "draft",
                  published_at: null,
                  seo: {},
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          };
        },
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        single: async () => ({ data: null, error: null }),
        maybeSingle: async () => {
          if (table === "projects") {
            return {
              data: {
                niche_intent: "ship",
                gtm_blueprint: { targetMarket: "founders" },
                content_strategy_snapshot: {},
              },
              error: null,
            };
          }
          if (table === "briefs") {
            return { data: [{ product_name: "Acme" }], error: null };
          }
          if (table === "blog_posts") {
            return {
              data: {
                id: postId,
                scope: "project",
                project_id: "proj-1",
                slug: "how-to-ship-faster",
                title: "How to ship faster",
                description: "desc",
                primary_keyword: "ship faster",
                body_md: "",
                faq: [],
                pillar: "GTM",
                intent: "informational",
                article_type: "explainer",
                vertical: "GTM",
                icp_segment: {},
                outline: {
                  workingTitle: "How to ship faster",
                  description: "desc",
                  primaryKeyword: "ship faster",
                  articleType: "explainer",
                  pillar: "GTM",
                  vertical: "GTM",
                  icpSegment: {},
                  sections: [
                    {
                      id: "s1",
                      heading: "Overview",
                      goal: "Intro",
                      assignedSourceUrls: [],
                      bodyMd: null,
                      status: "pending",
                    },
                    {
                      id: "s2",
                      heading: "Steps",
                      goal: "How",
                      assignedSourceUrls: [],
                      bodyMd: null,
                      status: "pending",
                    },
                    {
                      id: "s3",
                      heading: "FAQ",
                      goal: "Q&A",
                      assignedSourceUrls: [],
                      bodyMd: null,
                      status: "pending",
                    },
                  ],
                  faqQuestions: [],
                  approvedAt: new Date().toISOString(),
                },
                sections: [],
                research_dossier: dossier,
                generation_status: "drafting",
                status: "draft",
                published_at: null,
                seo: {},
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      };
      return chain;
    },
    blogPostUpdates,
    blogPostInserts,
    setPostId: (id: string) => {
      postId = id;
    },
  };

  return supabase;
}

function baseCtx(
  overrides: Partial<WorkerHandlerContext>
): WorkerHandlerContext {
  const supabase = createBlogWorkerSupabase();
  return {
    supabase: supabase as unknown as WorkerHandlerContext["supabase"],
    jobId: "job-1",
    projectId: "proj-1",
    dbJobId: "job-1",
    userId: "user-1",
    type: "blog_article_outline",
    payload: undefined,
    mockMode: true,
    mockContext: {
      projectId: "proj-1",
      jobId: "job-1",
      type: "blog_article_outline",
      seed: "test-seed",
    },
    ...overrides,
  };
}

describe("blog article worker handlers (mock mode)", () => {
  beforeEach(() => {
    vi.stubEnv("AI_ENGINE_MODE", "mock");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("processBlogArticleOutlineJob persists outline draft", async () => {
    const { processBlogArticleOutlineJob } =
      await import("./blog-article-outline");
    const result = await processBlogArticleOutlineJob(
      baseCtx({
        type: "blog_article_outline",
        payload: { concept, dossier, articleType: "explainer" },
      })
    );

    expect(result).toMatchObject({
      postId: "post-1",
      generation_status: "outlining",
      mock: true,
    });
    expect(result.outline).toBeTruthy();
  });

  it("processBlogArticleSectionJob updates section body", async () => {
    const { processBlogArticleSectionJob } =
      await import("./blog-article-section");
    const supabase = createBlogWorkerSupabase();
    const result = await processBlogArticleSectionJob(
      baseCtx({
        supabase: supabase as unknown as WorkerHandlerContext["supabase"],
        type: "blog_article_section",
        payload: {
          postId: "post-1",
          sectionId: "s1",
          approve: true,
        },
      })
    );

    expect(result).toMatchObject({
      postId: "post-1",
      sectionId: "s1",
      generation_status: "drafting",
      mock: true,
    });
    expect(supabase.blogPostUpdates.length).toBeGreaterThan(0);
  });
});
