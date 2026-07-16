import { assertJobNotCancelled } from "../worker-job-cancellation";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildMockContentStrategy } from "@/lib/ai/mock-engine/builders";
import { excerptBrandMarkdownForGtm } from "@/lib/gtm/brand-brief";
import { resolveBrandMarkdown } from "@/lib/brand-md-resolve";
import type { AssetResearchBundle } from "@/lib/studio/asset-harness/research-types";
import {
  CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
  CONTENT_PLAN_TIMEOUT_MS,
  withTimeout,
} from "../worker-timeouts";
import type { WorkerHandlerContext } from "../worker-context";
export async function processContentPlanJob(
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
    const strategy = buildMockContentStrategy(mockContext);
    const snapshot = {
      generatedAt: new Date().toISOString(),
      periodStart: new Date().toISOString().slice(0, 10),
      posts: strategy.postIdeas.map((idea, index) => ({
        id: `post-${index + 1}`,
        title: idea.title,
        description: idea.description,
        channel: idea.channel,
        week: idea.week,
        status: "draft",
      })),
    };
    await supabase
      .from("projects")
      .update({
        content_plan_snapshot: snapshot as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    result = { ok: true, mock: true };
  } else {
    await assertJobNotCancelled(
      supabase as any,
      dbJobId,
      "content plan cancelled before processing"
    );
    const mode =
      payload && (payload as { mode?: string }).mode === "add"
        ? "add"
        : "replace";
    const { data: project } = await supabase
      .from("projects")
      .select(
        "gtm_blueprint, content_strategy_snapshot, brand_story" +
          (mode === "add" ? ", content_plan_snapshot" : "")
      )
      .eq("id", projectId)
      .maybeSingle();
    const gtm = (project as { gtm_blueprint?: unknown } | null)?.gtm_blueprint;
    const strategySnapshot = (
      project as {
        content_strategy_snapshot?: Record<string, unknown> & {
          topicResearchSummary?: string;
          topicResearchTopics?: string[];
        };
      } | null
    )?.content_strategy_snapshot;
    if (!gtm || !strategySnapshot) {
      throw new Error("Missing GTM blueprint or content strategy snapshot");
    }
    const contentPillars = Array.isArray(strategySnapshot.contentPillars)
      ? strategySnapshot.contentPillars.filter(
          (pillar): pillar is string =>
            typeof pillar === "string" && pillar.trim().length > 0
        )
      : [];
    if (contentPillars.length === 0) {
      throw new Error(
        "content_strategy_snapshot missing contentPillars — run content_strategy before content_plan"
      );
    }
    const { generateContentPlanSnapshot } =
      await import("@/lib/content-plan/generate");
    const { runTopicResearch } =
      await import("@/lib/content-plan/topic-research");
    const { ensurePlatformTemplates } =
      await import("@/lib/content-templates/ensure");
    const { data: briefs } = await supabase
      .from("briefs")
      .select("product_name, one_liner, niche_keywords")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1);
    const productName =
      (briefs?.[0] as { product_name?: string } | undefined)?.product_name ??
      undefined;
    const briefOneLiner =
      (briefs?.[0] as { one_liner?: string } | undefined)?.one_liner ?? null;
    const nicheKeywords =
      (briefs?.[0] as { niche_keywords?: string[] } | undefined)
        ?.niche_keywords ?? [];
    const startDate =
      payload &&
      typeof (payload as { startDate?: unknown }).startDate === "string"
        ? String((payload as { startDate: string }).startDate)
        : undefined;

    const topicResearchTopics = Array.isArray(
      strategySnapshot.topicResearchTopics
    )
      ? (strategySnapshot.topicResearchTopics as string[])
      : undefined;

    let brandMdExcerpt: string | undefined;
    const brandStory =
      typeof (project as { brand_story?: unknown } | null)?.brand_story ===
      "string"
        ? String((project as { brand_story: string }).brand_story)
        : undefined;
    if (project) {
      try {
        const resolvedBrand = await resolveBrandMarkdown({
          supabase,
          projectId,
          productName: productName ?? "Brand",
          project: project as Record<string, unknown>,
          brief: (briefs?.[0] as Record<string, unknown> | undefined) ?? null,
        });
        brandMdExcerpt = excerptBrandMarkdownForGtm(resolvedBrand.markdown);
      } catch {
        console.warn(
          "[Worker][ContentPlan] brand markdown resolve failed; continuing without excerpt"
        );
      }
    }

    const researchBundle =
      payload &&
      typeof (payload as { researchBundle?: unknown }).researchBundle ===
        "object" &&
      (payload as { researchBundle?: unknown }).researchBundle !== null &&
      !Array.isArray((payload as { researchBundle?: unknown }).researchBundle)
        ? (payload as { researchBundle: AssetResearchBundle }).researchBundle
        : undefined;
    const researchSynthesis =
      typeof researchBundle?.synthesis === "string"
        ? researchBundle.synthesis
        : undefined;

    console.log("[Worker][ContentPlan] Starting standalone content_plan", {
      jobId,
      projectId,
      mode,
    });

    let topicResearchSummary =
      typeof strategySnapshot.topicResearchSummary === "string"
        ? strategySnapshot.topicResearchSummary
        : "";
    if (!topicResearchSummary) {
      try {
        console.log(
          "[Worker][ContentPlan] No topicResearchSummary in snapshot, running fallback research",
          { jobId, projectId }
        );
        const gtmAny = gtm as any;
        const topCompetitors = (project as { top_competitors?: unknown })
          ?.top_competitors;
        const competitorNames = Array.isArray(topCompetitors)
          ? (topCompetitors as unknown[])
              .map((c) =>
                typeof c === "string" ? c : (c as { name?: string })?.name
              )
              .filter((n): n is string => typeof n === "string" && n.length > 0)
          : [];
        const tr = await runTopicResearch(
          gtmAny.targetMarket ?? "",
          gtmAny.positioning ?? "",
          nicheKeywords,
          { productName, competitors: competitorNames }
        );
        topicResearchSummary = tr.summary;
        console.log("[Worker][ContentPlan] Topic research fallback completed", {
          jobId,
          projectId,
          summaryLength: topicResearchSummary.length,
        });
        await assertJobNotCancelled(
          supabase as any,
          dbJobId,
          "content plan cancelled after topic research"
        );
      } catch {
        console.warn("[Worker] Topic research fallback failed, continuing");
      }
    }

    let jtbdSummary = "";
    if (gtm && typeof (gtm as { jtbd?: unknown }).jtbd === "object") {
      const j = (gtm as { jtbd: Record<string, unknown> }).jtbd;
      jtbdSummary = [
        j.focusJob ? `Focus job: ${j.focusJob}` : "",
        j.jobPerformer ? `Job performer: ${j.jobPerformer}` : "",
        Array.isArray(j.jobStories)
          ? (
              j.jobStories as Array<{
                when?: string;
                wantTo?: string;
                soICan?: string;
              }>
            )
              .map(
                (s) =>
                  `When ${s.when}, I want to ${s.wantTo}, so I can ${s.soICan}`
              )
              .join("\n")
          : "",
        Array.isArray(j.successCriteria)
          ? (j.successCriteria as string[])
              .map((c) => `Success: ${c}`)
              .join("\n")
          : "",
      ]
        .filter(Boolean)
        .join("\n")
        .slice(0, 1500);
    }

    console.log(
      "[Worker][ContentPlan] Ensuring templates snapshot for plan generation",
      { jobId, projectId }
    );
    await assertJobNotCancelled(
      supabase as any,
      dbJobId,
      "content plan cancelled before templates ensure"
    );
    const plan = await runWithUsageContext(
      {
        projectId,
        jobId,
        userId,
        step: "content",
        substep: "content_plan",
      },
      async () => {
        const templates = await withTimeout(
          ensurePlatformTemplates(projectId, {
            includeHtml: false,
          }),
          CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
          `content_plan ensure templates timed out after ${Math.round(CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS / 1000)}s`
        );
        if (!templates) {
          throw new Error("Failed to ensure platform templates");
        }
        console.log("[Worker][ContentPlan] Templates ready", {
          jobId,
          projectId,
          templatesCount: templates.length,
        });
        return withTimeout(
          generateContentPlanSnapshot(
            gtm as any,
            strategySnapshot as any,
            templates,
            {
              topicResearch: topicResearchSummary,
              topicResearchTopics,
              jtbdSummary: jtbdSummary || undefined,
              productName,
              startDate,
              brandStory,
              brandMdExcerpt,
              oneLiner: briefOneLiner ?? undefined,
              researchSynthesis,
            }
          ),
          CONTENT_PLAN_TIMEOUT_MS,
          `content_plan timed out after ${Math.round(CONTENT_PLAN_TIMEOUT_MS / 1000)}s`
        );
      }
    );
    if (!plan) {
      throw new Error("generateContentPlanSnapshot returned null");
    }
    console.log("[Worker][ContentPlan] Plan generation completed", {
      jobId,
      projectId,
      posts: Array.isArray((plan as { posts?: unknown[] }).posts)
        ? ((plan as { posts: unknown[] }).posts ?? []).length
        : 0,
    });
    await assertJobNotCancelled(
      supabase as any,
      dbJobId,
      "content plan cancelled before snapshot save"
    );
    let snapshotToSave = plan;
    if (mode === "add") {
      const existing = (
        project as {
          content_plan_snapshot?: {
            posts?: typeof plan.posts;
            periodStart?: string;
          };
        }
      )?.content_plan_snapshot;
      const existingPosts = Array.isArray(existing?.posts)
        ? existing.posts
        : ([] as typeof plan.posts);
      const newPosts = plan.posts.map((p, i) => ({
        ...p,
        id: `post-${existingPosts.length + i + 1}`,
      }));
      snapshotToSave = {
        ...plan,
        posts: [...existingPosts, ...newPosts],
        generatedAt: plan.generatedAt,
        periodStart: plan.periodStart ?? existing?.periodStart,
      };
    }
    await supabase
      .from("projects")
      .update({
        content_plan_snapshot: snapshotToSave as unknown as Record<
          string,
          unknown
        >,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    console.log("[Worker][ContentPlan] Snapshot saved", {
      jobId,
      projectId,
      mode,
    });
    const { data: pulseProject } = await supabase
      .from("projects")
      .select("pulse_organization_id")
      .eq("id", projectId)
      .maybeSingle();
    const pulseOrgId = (
      pulseProject as { pulse_organization_id?: string | null } | null
    )?.pulse_organization_id;
    if (pulseOrgId && snapshotToSave) {
      try {
        const { syncPublishSlotsFromContentPlan } =
          await import("@/lib/pulse/publish-slot-store");
        const synced = await syncPublishSlotsFromContentPlan(supabase as any, {
          organizationId: pulseOrgId,
          projectId,
          plan: snapshotToSave as import("@/lib/content-plan/types").ContentPlanSnapshot,
        });
        console.log("[Worker][ContentPlan] Pulse slots synced", {
          jobId,
          projectId,
          upserted: synced.upserted,
        });
      } catch (syncErr) {
        console.warn("[Worker][ContentPlan] Pulse slot sync failed", syncErr);
      }
    }
    result = { ok: true };
  }
  return result;
}
