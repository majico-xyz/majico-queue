import { buildMockGuidelinesSnapshot } from "@/lib/ai/mock-engine/builders";
import { buildGuidelineGenerationDefaultsPatch } from "@/lib/guidelines/generate/apply-guideline-generation-defaults";
import { resolveProjectBrandFields } from "@/lib/guidelines/resolve-project-brand-fields";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import { resolveScratchBenchmarkFastFromPayload } from "@/lib/qa/scratch-benchmark-fast";
/**
 * Handles `guidelines` worker jobs.
 */
export async function processGuidelinesJob(ctx) {
    const { supabase, projectId, jobId, userId, payload, mockMode, mockContext } = ctx;
    if (mockMode) {
        const snapshots = buildMockGuidelinesSnapshot(mockContext);
        const { data: mockProject } = await supabase
            .from("projects")
            .select("heading_font, body_font, palette_tokens")
            .eq("id", projectId)
            .maybeSingle();
        const paletteSnapshot = snapshots.palette;
        const defaultsPatch = buildGuidelineGenerationDefaultsPatch((mockProject ?? {}), {
            fontPairs: snapshots.fontPairs,
            palettes: (paletteSnapshot.palettes ?? []),
            suggestedVariations: (paletteSnapshot.suggestedVariations ??
                []),
        });
        await supabase
            .from("projects")
            .update({
            guidelines_palette_snapshot: snapshots.palette,
            guidelines_font_pairs_snapshot: snapshots.fontPairs,
            guidelines_overview_snapshot: snapshots.overview,
            guidelines_sections_snapshot: snapshots.sections,
            ...defaultsPatch,
            updated_at: new Date().toISOString(),
        })
            .eq("id", projectId);
        return {
            paletteCount: 1,
            suggestedVariationCount: 0,
            fontPairCount: snapshots.fontPairs.length,
            hasOverviewSnapshot: true,
        };
    }
    const guidelinePayload = (payload ?? {});
    const benchmarkFast = resolveScratchBenchmarkFastFromPayload(guidelinePayload);
    console.log("[Worker][Guidelines] trigger_context", {
        jobId,
        projectId,
        source: guidelinePayload.source ?? null,
        sourceRoute: guidelinePayload.sourceRoute ?? null,
        sourceFlowId: guidelinePayload.sourceFlowId ?? null,
        sourceLogoNodeId: guidelinePayload.sourceLogoNodeId ?? null,
        updateExistingGuidelinesIntent: guidelinePayload.updateExistingGuidelinesIntent ?? false,
        updateAllGuidelineSectionsIntent: guidelinePayload.updateAllGuidelineSectionsIntent ?? false,
        sectionUpdateIntent: guidelinePayload.sectionUpdateIntent ?? false,
        targetedSections: Array.isArray(guidelinePayload.targetedSections)
            ? guidelinePayload.targetedSections
            : [],
        benchmarkFast,
    });
    console.log("[Worker][Guidelines] step: start", { jobId, projectId });
    const { data: project } = await supabase
        .from("projects")
        .select("name, primary_archetype, secondary_archetype, archetype_balance, brand_tones, niche_intent, brand_story, competitive_positioning, positioning_against_similar_names, top_competitors, flow_snapshot, palette_tokens, heading_font, body_font")
        .eq("id", projectId)
        .maybeSingle();
    if (!project) {
        throw new Error("Project not found for guidelines");
    }
    const { data: latestNicheJobs } = await supabase
        .from("jobs")
        .select("result")
        .eq("project_id", projectId)
        .in("type", ["niche_research", "brand_regen"])
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(1);
    const latestNicheJobResult = latestNicheJobs?.[0]?.result;
    const resolvedBrand = resolveProjectBrandFields(project, latestNicheJobResult ?? null);
    const projectForGeneration = {
        ...project,
        name: project.name ?? null,
        brand_story: resolvedBrand.brandStory,
        competitive_positioning: resolvedBrand.competitivePositioning,
        positioning_against_similar_names: resolvedBrand.positioningAgainstSimilarNames,
        primary_archetype: resolvedBrand.primaryArchetype,
        secondary_archetype: resolvedBrand.secondaryArchetype,
        archetype_balance: resolvedBrand.archetypeBalance,
        brand_tones: resolvedBrand.brandTones,
        top_competitors: resolvedBrand.topCompetitors,
        niche_intent: resolvedBrand.nicheIntent,
    };
    console.log("[Worker][Guidelines] step: project_context", {
        jobId,
        projectId,
        primaryArchetype: resolvedBrand.primaryArchetype,
        secondaryArchetype: resolvedBrand.secondaryArchetype,
        hasBrandStory: !!resolvedBrand.brandStory?.trim(),
    });
    const { generateGuidelinesSnapshots } = await import("@/lib/guidelines/generate");
    console.log("[Worker][Guidelines] step: generate_snapshots start", {
        jobId,
        projectId,
    });
    const snapshots = await runWithUsageContext({ projectId, jobId, userId }, () => generateGuidelinesSnapshots(projectId, projectForGeneration, {
        benchmarkFast,
    }));
    console.log("[Worker][Guidelines] step: done", {
        jobId,
        projectId,
        paletteCount: snapshots?.paletteCount ?? 0,
        suggestedVariationCount: snapshots
            ?.suggestedVariationCount ?? 0,
        fontPairCount: snapshots?.fontPairCount ?? 0,
        hasOverviewSnapshot: snapshots
            ?.hasOverviewSnapshot ?? false,
    });
    return snapshots;
}
