import { runWithUsageContext } from "@/lib/llm/usage.server";
import {
  buildMockContentStrategy,
  buildMockTopicResearch,
} from "@/lib/ai/mock-engine/builders";
import {
  CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
  withTimeout,
} from "../worker-timeouts";
import type { WorkerHandlerContext } from "../worker-context";
import {
  buildBrandBrief,
  buildBrandContextForContent,
} from "@/lib/content-strategy/brand-brief";
import {
  SCRATCH_BENCHMARK_FAST_CONTENT_PLATFORMS,
  resolveScratchBenchmarkFastFromPayload,
} from "@/lib/qa/scratch-benchmark-fast";
export async function processContentStrategyJob(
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
  const supabase = ctx.supabase as any;
  let result: Record<string, unknown>;
  if (mockMode) {
    const pipeline =
      payload &&
      typeof (payload as { pipeline?: unknown }).pipeline === "string"
        ? String((payload as { pipeline: string }).pipeline)
        : null;
    const benchmarkFast = resolveScratchBenchmarkFastFromPayload(
      payload as { benchmarkFast?: unknown } | null | undefined
    );
    const topicResearch = buildMockTopicResearch(mockContext);
    const strategy = buildMockContentStrategy(mockContext);
    await supabase
      .from("projects")
      .update({
        content_strategy_snapshot: {
          ...strategy,
          topicResearchSummary: topicResearch.summary,
          topicResearchTopics: topicResearch.topics,
        } as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    if (pipeline === "all") {
      await supabase
        .from("projects")
        .update({
          content_templates_snapshot: {
            templates: [
              {
                id: "mock-linkedin-text",
                platform: "LinkedIn",
                type: "text",
                name: "Mock LinkedIn Text Template",
                structure: "Hook -> Lesson -> CTA",
              },
            ],
            htmlTemplates: [],
          } as Record<string, unknown>,
          content_plan_snapshot: {
            generatedAt: new Date().toISOString(),
            periodStart: new Date().toISOString().slice(0, 10),
            posts: strategy.postIdeas.map((idea, index) => ({
              id: `post-${index + 1}`,
              title: idea.title,
              channel: idea.channel,
              week: idea.week,
              status: "draft",
            })),
          } as Record<string, unknown>,
          updated_at: new Date().toISOString(),
        })
        .eq("id", projectId);
    }
    result = { ok: true, pipeline: pipeline ?? undefined, mock: true };
  } else {
    const { generateContentStrategy } =
      await import("@/lib/content-strategy/generate");
    const { runTopicResearch } =
      await import("@/lib/content-plan/topic-research");
    const pipeline =
      payload &&
      typeof (payload as { pipeline?: unknown }).pipeline === "string"
        ? String((payload as { pipeline: string }).pipeline)
        : null;
    const benchmarkFast = resolveScratchBenchmarkFastFromPayload(
      payload as { benchmarkFast?: unknown } | null | undefined
    );
    const startDate =
      payload &&
      typeof (payload as { startDate?: unknown }).startDate === "string"
        ? String((payload as { startDate: string }).startDate)
        : undefined;
    const { data: project } = await supabase
      .from("projects")
      .select(
        "brand_story, competitive_positioning, brand_tones, gtm_blueprint, primary_archetype, secondary_archetype, top_competitors, content_strategy_snapshot"
      )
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
    const brandBrief = project
      ? (buildBrandContextForContent(
          { ...project, product_name: productName } as any,
          productName
        ) ??
        buildBrandBrief(project as any, productName) ??
        `Product: ${productName}`)
      : `Product: ${productName}`;
    const focus =
      payload && typeof (payload as { focus?: unknown }).focus === "string"
        ? String((payload as { focus: string }).focus)
        : undefined;
    const gtmContext =
      payload &&
      typeof (payload as { gtmContext?: unknown }).gtmContext === "object"
        ? ((payload as { gtmContext: unknown }).gtmContext as any)
        : undefined;

    const gtmBlueprint = (project as { gtm_blueprint?: any } | null)
      ?.gtm_blueprint;
    const existingSnapshot = (
      project as {
        content_strategy_snapshot?: {
          topicResearchSummary?: string;
          topicResearchTopics?: string[];
        } | null;
      }
    )?.content_strategy_snapshot;
    let topicResearch = existingSnapshot?.topicResearchSummary ?? "";
    let topicResearchTopics: string[] = Array.isArray(
      existingSnapshot?.topicResearchTopics
    )
      ? existingSnapshot.topicResearchTopics
      : [];
    let jtbdSummary = "";
    if (gtmBlueprint) {
      if (topicResearchTopics.length === 0) {
        try {
          console.log(
            "[Worker][ContentStrategy] Running topic research (no saved topics yet)"
          );
          const topCompetitors = (project as { top_competitors?: unknown })
            ?.top_competitors;
          const competitorNames = Array.isArray(topCompetitors)
            ? (topCompetitors as unknown[])
                .map((c) =>
                  typeof c === "string" ? c : (c as { name?: string })?.name
                )
                .filter(
                  (n): n is string => typeof n === "string" && n.length > 0
                )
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
          topicResearch = tr.summary;
          topicResearchTopics = tr.topics ?? [];
          console.log(
            `[Worker][ContentStrategy] Topic research done: ${topicResearchTopics.length} topics`
          );
        } catch (err) {
          console.warn(
            "[Worker][ContentStrategy] Topic research failed, continuing without it:",
            err instanceof Error ? err.message : String(err)
          );
        }
      } else {
        console.log(
          `[Worker][ContentStrategy] Using saved topic research (${topicResearchTopics.length} topics)`
        );
      }
      if (gtmBlueprint.jtbd) {
        const j = gtmBlueprint.jtbd;
        jtbdSummary = [
          j.focusJob ? `Focus job: ${j.focusJob}` : "",
          j.jobPerformer ? `Job performer: ${j.jobPerformer}` : "",
          ...(j.jobStories ?? []).map(
            (s: any) =>
              `When ${s.when}, I want to ${s.wantTo}, so I can ${s.soICan}`
          ),
          ...(j.successCriteria ?? []).map((c: string) => `Success: ${c}`),
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 1500);
      }
    }

    console.log(
      `[Worker][ContentStrategy] Injecting into generateContentStrategy: topicResearch string length=${topicResearch.length} (deduped topics list + snippet block; see above for deduped topics only), jtbdSummary length=${jtbdSummary.length}`
    );
    const strategy = await runWithUsageContext(
      { projectId, jobId: dbJobId, userId },
      () =>
        generateContentStrategy(brandBrief, focus, gtmContext, {
          topicResearch,
          jtbdSummary,
        })
    );
    if (!strategy) {
      throw new Error("generateContentStrategy returned null");
    }
    // Log generated content strategy for visibility in worker logs
    console.log(
      "[Worker][ContentStrategy] ---------- Generated strategy ----------"
    );
    console.log(
      "[Worker][ContentStrategy] contentPillars:",
      JSON.stringify(strategy.contentPillars, null, 2)
    );
    console.log(
      "[Worker][ContentStrategy] cadence:",
      JSON.stringify(strategy.cadence, null, 2)
    );
    console.log(
      "[Worker][ContentStrategy] toneNotes:",
      strategy.toneNotes ?? "(none)"
    );
    if (
      strategy.contentBuckets &&
      Array.isArray(strategy.contentBuckets) &&
      strategy.contentBuckets.length > 0
    ) {
      console.log(
        "[Worker][ContentStrategy] contentBuckets:",
        strategy.contentBuckets.length
      );
      strategy.contentBuckets.forEach((b, i) => {
        console.log(
          `  [${i + 1}] ${b.name} | pillar=${b.pillar} | ${b.funnelStage} | ${b.mixCategory}`
        );
        console.log(
          `      ${(b.description ?? "").slice(0, 120)}${(b.description ?? "").length > 120 ? "…" : ""}`
        );
      });
    } else {
      console.log("[Worker][ContentStrategy] contentBuckets: (none)");
    }
    console.log(
      "[Worker][ContentStrategy] postIdeas:",
      strategy.postIdeas?.length ?? 0
    );
    (strategy.postIdeas ?? []).forEach((p, i) => {
      const desc =
        typeof p.description === "string"
          ? p.description.slice(0, 100) +
            (p.description.length > 100 ? "…" : "")
          : "";
      console.log(
        `  [${i + 1}] "${p.title ?? ""}" | ${p.channel ?? "—"} | week ${p.week ?? "—"} | ${p.format ?? "text"}`
      );
      if (desc) console.log(`      ${desc}`);
    });
    console.log(
      "[Worker][ContentStrategy] ---------- End generated strategy ----------"
    );
    await supabase
      .from("projects")
      .update({
        content_strategy_snapshot: {
          ...strategy,
          topicResearchSummary: topicResearch,
          topicResearchTopics,
        } as unknown as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);

    // If this is the "all" pipeline, continue with templates + plan inside the same job.
    if (pipeline === "all") {
      await supabase
        .from("jobs")
        .update({ phase: 1, updated_at: new Date().toISOString() })
        .eq("id", dbJobId);

      // Phase 1: generate templates snapshot (all platforms/types).
      const {
        generatePlatformTemplates,
        generateHtmlTemplateForAsset,
        PLATFORM_CONTENT_TYPES,
      } = await import("@/lib/content-templates/generate");

      const gtmAny = gtmBlueprint as any;
      const allPlatforms = Object.keys(
        PLATFORM_CONTENT_TYPES as Record<string, string[]>
      );
      const allowed = new Set<string>();
      if (benchmarkFast) {
        for (const platform of SCRATCH_BENCHMARK_FAST_CONTENT_PLATFORMS) {
          allowed.add(platform);
        }
      } else {
        // Always include our core platforms.
        allowed.add("LinkedIn");
        allowed.add("X");
        (gtmAny?.supportingChannels ?? []).forEach((ch: unknown) => {
          if (typeof ch === "string" && allPlatforms.includes(ch))
            allowed.add(ch);
        });
      }

      const templatesAll = await runWithUsageContext(
        { projectId, jobId: dbJobId, userId },
        () => generatePlatformTemplates(gtmAny, strategy as any)
      );
      if (!templatesAll) {
        throw new Error("generatePlatformTemplates returned null");
      }
      const templates: unknown[] = Array.isArray(templatesAll)
        ? (templatesAll as unknown[]).filter((t) => {
            const p = (t as { platform?: unknown })?.platform;
            return typeof p === "string" ? allowed.has(p) : true;
          })
        : [];
      const htmlTemplates: unknown[] = [];
      for (const platform of allPlatforms) {
        if (!allowed.has(platform)) continue;
        const types =
          (PLATFORM_CONTENT_TYPES as Record<string, string[]>)[platform] ?? [];
        for (const contentType of types) {
          try {
            const htmlTemplate = await runWithUsageContext(
              { projectId, jobId: dbJobId, userId },
              () =>
                generateHtmlTemplateForAsset(
                  gtmAny,
                  strategy as any,
                  platform as any,
                  contentType as any
                )
            );
            if (htmlTemplate) htmlTemplates.push(htmlTemplate);
          } catch {
            // continue with other platform/type
          }
        }
      }

      await supabase
        .from("projects")
        .update({
          content_templates_snapshot: {
            templates,
            htmlTemplates,
          } as unknown as Record<string, unknown>,
          updated_at: new Date().toISOString(),
        })
        .eq("id", projectId);

      await supabase
        .from("jobs")
        .update({ phase: 2, updated_at: new Date().toISOString() })
        .eq("id", dbJobId);

      // Phase 2: generate content plan snapshot.
      const { generateContentPlanSnapshot } =
        await import("@/lib/content-plan/generate");
      const { ensurePlatformTemplates } =
        await import("@/lib/content-templates/ensure");

      const templatesSnapshot = await withTimeout(
        ensurePlatformTemplates(projectId, {
          includeHtml: false,
        }),
        CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
        `content_plan ensure templates timed out after ${Math.round(CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS / 1000)}s`
      );
      if (!templatesSnapshot) {
        throw new Error("Failed to ensure platform templates");
      }

      const plan = await runWithUsageContext(
        {
          projectId,
          jobId: dbJobId,
          userId,
          step: "content",
          substep: "content_plan",
        },
        () =>
          generateContentPlanSnapshot(
            gtmAny,
            strategy as any,
            templatesSnapshot,
            {
              topicResearch: topicResearch || undefined,
              topicResearchTopics: topicResearchTopics.length
                ? topicResearchTopics
                : undefined,
              jtbdSummary: jtbdSummary || undefined,
              productName,
              startDate,
            }
          )
      );
      if (!plan) {
        throw new Error("generateContentPlanSnapshot returned null");
      }
      await supabase
        .from("projects")
        .update({
          content_plan_snapshot: plan as unknown as Record<string, unknown>,
          updated_at: new Date().toISOString(),
        })
        .eq("id", projectId);
    }

    result = { ok: true, pipeline: pipeline ?? undefined };
  }
  return result;
}
