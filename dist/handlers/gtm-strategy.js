import { buildMockGtmBlueprint } from "@/lib/ai/mock-engine/builders";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildGtmBrandBrief, excerptBrandMarkdownForGtm, } from "@/lib/gtm/brand-brief";
import { resolveBrandMarkdown } from "@/lib/brand-md-resolve";
import { resolveStudioOperatingMode } from "@/lib/studio/studio-operating-mode";
/**
 * Handles `gtm_strategy` and `gtm_jtbd_regen` worker jobs.
 */
export async function processGtmStrategyJob(ctx) {
    const { supabase, projectId, jobId, dbJobId, userId, type, payload, mockMode, mockContext, } = ctx;
    if (mockMode) {
        const blueprint = buildMockGtmBlueprint(mockContext);
        await supabase
            .from("projects")
            .update({
            gtm_blueprint: blueprint,
            updated_at: new Date().toISOString(),
        })
            .eq("id", projectId);
        return blueprint;
    }
    const { generateGtmStrategy } = await import("@/lib/gtm/generate");
    const { runGtmRoleResearch } = await import("@/lib/gtm/role-research");
    const { data: project } = await supabase
        .from("projects")
        .select("brand_story, competitive_positioning, brand_tones, gtm_blueprint, gtm_role_research_snapshot, gtm_primary_role, top_competitors, competitor_dimensions, studio_guidance")
        .eq("id", projectId)
        .maybeSingle();
    const { data: briefs } = await supabase
        .from("briefs")
        .select("product_name, one_liner, raw")
        .eq("project_id", projectId)
        .order("created_at", { ascending: false })
        .limit(1);
    const productName = briefs?.[0]?.product_name ??
        "Brand";
    const briefOneLiner = briefs?.[0]?.one_liner ?? null;
    const operatingMode = resolveStudioOperatingMode({
        studioGuidance: project
            ?.studio_guidance,
        briefRaw: briefs?.[0]?.raw,
    });
    const audience = payload && typeof payload.audience === "string"
        ? String(payload.audience)
        : undefined;
    const researchBundle = payload &&
        typeof payload.researchBundle === "object" &&
        payload.researchBundle !== null &&
        !Array.isArray(payload.researchBundle)
        ? payload.researchBundle
        : undefined;
    const researchSynthesis = typeof researchBundle?.synthesis === "string"
        ? researchBundle.synthesis
        : undefined;
    let brandMdExcerpt;
    if (project) {
        try {
            const resolvedBrand = await resolveBrandMarkdown({
                supabase: supabase,
                projectId,
                productName,
                project: project,
                brief: briefs?.[0] ?? null,
            });
            brandMdExcerpt = excerptBrandMarkdownForGtm(resolvedBrand.markdown);
        }
        catch (err) {
            console.warn("[Worker][GTM] brand markdown resolve failed; continuing without excerpt", err instanceof Error ? err.message : err);
        }
    }
    const brandBrief = project
        ? buildGtmBrandBrief(project, productName, {
            oneLiner: briefOneLiner,
            brandMdExcerpt,
            researchSynthesis,
        })
        : `Product: ${productName}`;
    if (type === "gtm_strategy" &&
        project &&
        !project
            .gtm_role_research_snapshot &&
        !project.gtm_primary_role) {
        try {
            console.log("[Worker][GTM] Running initial GTM role research before strategy generation", { jobId, projectId });
            const snapshot = await runWithUsageContext({
                projectId,
                jobId,
                userId,
                step: "gtm",
                substep: "gtm_role_research",
            }, () => runGtmRoleResearch(brandBrief, productName, audience, operatingMode));
            if (snapshot) {
                await supabase
                    .from("projects")
                    .update({
                    gtm_role_research_snapshot: snapshot,
                    updated_at: new Date().toISOString(),
                })
                    .eq("id", projectId);
            }
        }
        catch (err) {
            console.warn("[Worker][GTM] GTM role research failed; continuing without snapshot", err instanceof Error ? err.message : err);
        }
    }
    const focusJobOverride = payload && typeof payload.focusJob === "string"
        ? String(payload.focusJob)
        : undefined;
    const jobPerformerOverride = payload && typeof payload.jobPerformer === "string"
        ? String(payload.jobPerformer)
        : undefined;
    const roleOverrideForNewJtbd = (jobPerformerOverride?.trim() || focusJobOverride?.trim()) ?? false;
    let existingJtbd;
    if (type === "gtm_strategy" && !roleOverrideForNewJtbd) {
        if (payload && typeof payload.jtbd === "object" && payload.jtbd !== null) {
            existingJtbd = payload.jtbd;
        }
        else if (project &&
            project.gtm_blueprint &&
            typeof project
                .gtm_blueprint === "object") {
            existingJtbd = project
                .gtm_blueprint.jtbd;
        }
    }
    let competitorGapInsights;
    try {
        const { gatherCompetitorGapInsightsFromWeb } = await import("@/lib/competitor-gaps");
        const topCompetitorsRaw = project
            ?.top_competitors;
        const competitorNames = Array.isArray(topCompetitorsRaw)
            ? topCompetitorsRaw
                .map((c) => typeof c === "string" ? c : c?.name)
                .filter((name) => typeof name === "string" && name.trim().length > 0)
                .slice(0, 3)
            : [];
        if (competitorNames.length > 0) {
            const gapResearch = await gatherCompetitorGapInsightsFromWeb(competitorNames, audience);
            competitorGapInsights = gapResearch?.summary ?? undefined;
        }
    }
    catch (err) {
        console.warn("[Worker][GTM] competitor gap research failed; continuing without it", err instanceof Error ? err.message : err);
    }
    console.log("[Worker][GTM] Starting generateGtmStrategy", {
        jobId,
        projectId,
        type,
        brandBriefPreview: brandBrief.slice(0, 300),
        productName,
        audience,
        jtbdInput: existingJtbd ?? null,
        jtbdOverrides: focusJobOverride || jobPerformerOverride
            ? {
                focusJobOverride,
                jobPerformerOverride,
            }
            : null,
    });
    const blueprint = await runWithUsageContext({ projectId, jobId, userId, step: "gtm", substep: "gtm_strategy" }, () => generateGtmStrategy(brandBrief, productName, audience, {
        onPhase: async (phase) => {
            await supabase
                .from("jobs")
                .update({ phase, updated_at: new Date().toISOString() })
                .eq("id", dbJobId);
        },
        focusJobOverride,
        jobPerformerOverride,
        existingJtbd,
        competitorGapInsights,
        operatingMode,
    }));
    if (!blueprint) {
        throw new Error("generateGtmStrategy returned null");
    }
    console.log("[Worker][GTM] Completed generateGtmStrategy", {
        jobId,
        projectId,
        type,
        blueprint,
    });
    const nextGtmBlueprint = type === "gtm_jtbd_regen" &&
        project &&
        project.gtm_blueprint &&
        typeof project.gtm_blueprint === "object"
        ? {
            ...(project
                .gtm_blueprint ?? {}),
            jtbd: blueprint.jtbd,
        }
        : blueprint;
    if (type === "gtm_jtbd_regen") {
        console.log("[Worker][GTM] Persisting JTBD-only update (keeping existing GTM blueprint fields)", {
            jobId,
            projectId,
            hasJtbd: !!blueprint.jtbd,
        });
    }
    await supabase
        .from("projects")
        .update({
        gtm_blueprint: nextGtmBlueprint,
        updated_at: new Date().toISOString(),
    })
        .eq("id", projectId);
    return nextGtmBlueprint;
}
