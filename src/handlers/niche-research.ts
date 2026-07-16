import { buildMockDimensionCompetitorAnalysis } from "@/lib/llm/niche/dimension-competitors";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import { runCompetitiveDensityScan } from "@/lib/market/run-competitive-density-scan";
import { runNicheResearch } from "@/lib/search/niche-research";
import { resolveStudioOperatingMode } from "@/lib/studio/studio-operating-mode";
import { enqueueGuidelinesIfMissing } from "@/lib/guidelines/enqueue-guidelines-if-missing";
import { assertJobNotCancelled } from "../worker-job-cancellation";
import type { WorkerHandlerContext } from "../worker-context";

function buildMockNicheResearchResult(
  payload: Record<string, unknown> | undefined
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    nicheSummary:
      "Mock mode: audience demand centers on consistent educational content and clearer differentiation.",
    suggestedArchetype: "sage",
    suggestedSecondary: "creator",
    rationale: "Deterministic mock output for fast UI and worker testing.",
    suggestedBalance: 0.6,
    balanceReason: "Sage-led tone with creator-style approachability.",
    suggestedTones: [{ id: "confident" }, { id: "practical" }],
    suggestedPositioning:
      "Help small SaaS teams ship trustworthy growth content in less time.",
    positioningReason: "Focuses on speed, trust, and practical outcomes.",
    suggestedBrandStory:
      "Built for founders who need repeatable growth without bloated workflows.",
    topCompetitors: [],
    relevantCompetitors: [],
    competitorSearchQueryCount: 0,
    competitorSearchQueries: [],
    competitivePositioning: "Practical over performative marketing.",
    competitorGapInsights: null,
    companiesWithSameName: [],
    nameOccupancySummary: null,
    positioningAgainstSimilarNames: null,
    suggestedLogoIds: [],
    competitorDimensions: buildMockDimensionCompetitorAnalysis(
      typeof payload?.productName === "string"
        ? payload.productName
        : "Reliefboard"
    ),
  };
  if (payload?.marketRealityScan) {
    result.marketReality = {
      reality_signal: 55,
      duplicate_likelihood: "medium",
      trend: "unknown",
      evidence: [
        {
          source: "github",
          type: "repo_count",
          query: "mock",
          count: 120,
        },
      ],
      top_similars: [
        {
          name: "mock/repo",
          url: "https://github.com/mock/repo",
          stars: 400,
          description: "Mock scan output for UI tests.",
        },
      ],
      pivot_hints: [
        "Mock mode: market scan is stubbed. Disable mock engine to run real index queries.",
      ],
      meta: {
        version: 1,
        checked_at: new Date().toISOString(),
        sources_used: ["github", "hackernews", "npm", "google"],
      },
    };
  }
  return result;
}

function researchToResult(
  research: Awaited<ReturnType<typeof runNicheResearch>>
): Record<string, unknown> {
  return {
    nicheSummary: research.nicheSummary,
    suggestedArchetype: research.suggestedArchetype,
    suggestedSecondary: research.suggestedSecondary,
    rationale: research.rationale,
    suggestedBalance: research.suggestedBalance,
    balanceReason: research.balanceReason,
    suggestedTones: research.suggestedTones,
    suggestedPositioning: research.suggestedPositioning,
    positioningReason: research.positioningReason,
    suggestedBrandStory: research.suggestedBrandStory,
    topCompetitors: research.topCompetitors ?? [],
    relevantCompetitors: research.relevantCompetitors ?? [],
    competitorSearchQueryCount: research.competitorSearchQueryCount ?? 0,
    competitorSearchQueries: research.competitorSearchQueries ?? [],
    competitivePositioning: research.competitivePositioning ?? null,
    competitorGapInsights: research.competitorGapInsights ?? null,
    companiesWithSameName: research.companiesWithSameName ?? [],
    nameOccupancySummary: research.nameOccupancySummary ?? null,
    positioningAgainstSimilarNames:
      research.positioningAgainstSimilarNames ?? null,
    suggestedLogoIds: research.suggestedLogoIds,
    competitorDimensions: research.competitorDimensions ?? null,
  };
}

async function persistNicheResearchToProject(
  ctx: WorkerHandlerContext,
  research: Awaited<ReturnType<typeof runNicheResearch>>,
  options: { overwrite: boolean }
): Promise<void> {
  const { overwrite } = options;
  let existing: Record<string, unknown> | null = null;
  if (!overwrite) {
    const { data } = await (ctx.supabase as any)
      .from("projects")
      .select(
        "brand_story, competitive_positioning, positioning_against_similar_names, primary_archetype, secondary_archetype, archetype_balance, brand_tones, top_competitors, competitor_dimensions, niche_intent"
      )
      .eq("id", ctx.projectId)
      .maybeSingle();
    existing = (data as Record<string, unknown> | null) ?? null;
  }

  const hasValue = (value: unknown) =>
    typeof value === "string" && value.trim().length > 0;

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (
    typeof research.suggestedArchetype === "string" &&
    research.suggestedArchetype.trim() &&
    (overwrite || !hasValue(existing?.primary_archetype))
  ) {
    updates.primary_archetype = research.suggestedArchetype.trim();
  }
  if (
    typeof research.suggestedSecondary === "string" &&
    research.suggestedSecondary.trim() &&
    (overwrite || !hasValue(existing?.secondary_archetype))
  ) {
    updates.secondary_archetype = research.suggestedSecondary.trim();
  }
  if (
    typeof research.suggestedBalance === "number" &&
    research.suggestedBalance >= 0 &&
    research.suggestedBalance <= 1 &&
    (overwrite ||
      typeof existing?.archetype_balance !== "number" ||
      !Number.isFinite(existing.archetype_balance))
  ) {
    updates.archetype_balance = research.suggestedBalance;
  }
  if (Array.isArray(research.suggestedTones)) {
    const toneIds = research.suggestedTones
      .map((t: { id?: string }) =>
        typeof t?.id === "string" ? t.id.trim() : null
      )
      .filter((id): id is string => !!id)
      .slice(0, 3);
    const existingTones = Array.isArray(existing?.brand_tones)
      ? (existing?.brand_tones as unknown[]).filter(
          (tone): tone is string => typeof tone === "string" && !!tone.trim()
        )
      : [];
    if (toneIds.length > 0 && (overwrite || existingTones.length === 0)) {
      updates.brand_tones = toneIds;
    }
  }
  if (
    typeof research.suggestedPositioning === "string" &&
    research.suggestedPositioning.trim() &&
    (overwrite || !hasValue(existing?.niche_intent))
  ) {
    updates.niche_intent = research.suggestedPositioning.trim();
  }
  if (
    typeof research.suggestedBrandStory === "string" &&
    research.suggestedBrandStory.trim() &&
    (overwrite || !hasValue(existing?.brand_story))
  ) {
    updates.brand_story = research.suggestedBrandStory.trim();
  }
  if (overwrite || !hasValue(existing?.competitive_positioning)) {
    const competitiveCopy =
      typeof research.competitivePositioning === "string" &&
      research.competitivePositioning.trim()
        ? research.competitivePositioning.trim()
        : typeof research.suggestedPositioning === "string" &&
            research.suggestedPositioning.trim()
          ? research.suggestedPositioning.trim()
          : null;
    if (competitiveCopy) updates.competitive_positioning = competitiveCopy;
  }
  if (
    typeof research.positioningAgainstSimilarNames === "string" &&
    research.positioningAgainstSimilarNames.trim() &&
    (overwrite || !hasValue(existing?.positioning_against_similar_names))
  ) {
    updates.positioning_against_similar_names =
      research.positioningAgainstSimilarNames.trim();
  }
  if (Array.isArray(research.topCompetitors)) {
    const existingCompetitors = Array.isArray(existing?.top_competitors)
      ? existing?.top_competitors
      : [];
    if (overwrite || existingCompetitors.length === 0) {
      updates.top_competitors = research.topCompetitors;
    }
  }
  if (
    research.competitorDimensions &&
    Array.isArray(research.competitorDimensions.dimensions) &&
    research.competitorDimensions.dimensions.length > 0
  ) {
    const existingDimensions = existing?.competitor_dimensions;
    const hasExisting =
      existingDimensions &&
      typeof existingDimensions === "object" &&
      Array.isArray(
        (existingDimensions as { dimensions?: unknown }).dimensions
      ) &&
      ((existingDimensions as { dimensions: unknown[] }).dimensions.length ??
        0) > 0;
    if (overwrite || !hasExisting) {
      updates.competitor_dimensions = research.competitorDimensions;
    }
  }
  if (Object.keys(updates).length > 1) {
    await (ctx.supabase as any)
      .from("projects")
      .update(updates)
      .eq("id", ctx.projectId);
  }
}

async function maybeEnqueueGuidelinesAfterNicheResearch(
  ctx: WorkerHandlerContext,
  payload: Record<string, unknown> | undefined
): Promise<string | null> {
  const { data: project } = await (ctx.supabase as any)
    .from("projects")
    .select(
      "palette_tokens, heading_font, body_font, logo_svg, selected_logo_template_id, guidelines_palette_snapshot, guidelines_font_pairs_snapshot, guidelines_overview_snapshot, guidelines_sections_snapshot"
    )
    .eq("id", ctx.projectId)
    .maybeSingle();

  const result = await enqueueGuidelinesIfMissing(
    ctx.supabase as unknown as Parameters<typeof enqueueGuidelinesIfMissing>[0],
    ctx.projectId,
    (project ?? {}) as Parameters<typeof enqueueGuidelinesIfMissing>[2],
    {
      source: "niche-research-auto",
      sourceRoute: "worker/niche-research",
      sourceFlowId:
        typeof payload?.sourceFlowId === "string" ? payload.sourceFlowId : null,
    }
  );
  if (result.action === "enqueued") return result.jobId;
  if (result.action === "failed") {
    console.warn("[Worker][NicheResearch] guidelines auto-enqueue failed", {
      projectId: ctx.projectId,
      error: result.error,
    });
  }
  return null;
}

/**
 * Handles `niche_research` and `brand_regen` worker jobs.
 */
export async function processNicheResearchJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const {
    supabase,
    projectId,
    jobId,
    dbJobId,
    userId,
    type,
    payload,
    mockMode,
  } = ctx;

  if (mockMode) {
    return buildMockNicheResearchResult(payload);
  }

  const { data: brief } = await (supabase as any)
    .from("briefs")
    .select("product_name, one_liner, audience, niche_keywords, raw")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  const { data: projectRow } = await (supabase as any)
    .from("projects")
    .select("studio_guidance")
    .eq("id", projectId)
    .maybeSingle();
  const mode = resolveStudioOperatingMode({
    studioGuidance: projectRow?.studio_guidance,
    briefRaw: brief?.raw,
  });
  const research = await runWithUsageContext(
    { projectId, jobId, userId, step: "niche" },
    () =>
      runNicheResearch(brief, {
        onPhase: async (phase) => {
          await (supabase as any)
            .from("jobs")
            .update({ phase, updated_at: new Date().toISOString() })
            .eq("id", dbJobId);
        },
        refinementDirective:
          typeof payload?.refinementDirective === "string"
            ? payload.refinementDirective
            : undefined,
        operatingMode: mode,
      })
  );
  await assertJobNotCancelled(
    supabase as unknown as Parameters<typeof assertJobNotCancelled>[0],
    dbJobId,
    "cancelled after niche research"
  );
  const result = researchToResult(research);
  if (payload?.marketRealityScan && mode === "saas") {
    const marketReality = await runCompetitiveDensityScan(brief);
    result.marketReality = marketReality;
  }
  if (type === "brand_regen") {
    await persistNicheResearchToProject(ctx, research, { overwrite: true });
  } else {
    await persistNicheResearchToProject(ctx, research, { overwrite: false });
  }
  const guidelinesJobId = await maybeEnqueueGuidelinesAfterNicheResearch(
    ctx,
    (payload ?? {}) as Record<string, unknown>
  );
  if (guidelinesJobId) {
    result.guidelinesJobId = guidelinesJobId;
  }
  return result;
}
