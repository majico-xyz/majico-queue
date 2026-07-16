import { getAiEngineMode, getAiMockSeed } from "@/lib/ai/mock-engine-config";
import { shouldUseMockEngineInWorker } from "@/lib/ai/mock-engine/worker-gate";
import { processArchetypeSuggestionJob } from "./handlers/archetype-suggestion";
import { processBlogDeepResearchJob } from "./handlers/blog-deep-research";
import { processContentPlanJob } from "./handlers/content-plan";
import { processContentStrategyJob } from "./handlers/content-strategy";
import { processContentTemplatesJob } from "./handlers/content-templates";
import { processContentTopicResearchJob } from "./handlers/content-topic-research";
import { processCreativeBatchJob } from "./handlers/creative-batch";
import { processCreativeRefineJob } from "./handlers/creative-refine";
import { processGtmRoleResearchJob } from "./handlers/gtm-role-research";
import { processGtmStrategyJob } from "./handlers/gtm-strategy";
import { processGuidelinesJob } from "./handlers/guidelines";
import { processLogoBatchJob } from "./handlers/logo-batch";
import { processAssetHarnessJob } from "./handlers/asset-harness";
import { processNicheResearchJob } from "./handlers/niche-research";
import { processRepoImportJob } from "./handlers/repo-import";
import { processGitPublishJob } from "./handlers/git-publish";
import { processStudioDesignMdJob } from "./handlers/studio-design-md";
import { processStudioBrandMdJob } from "./handlers/studio-brand-md";
import { assertJobNotCancelled, CANCELLED_BY_USER_MARKER, } from "./worker-job-cancellation";
import { upsertProjectAssetIfAvailable } from "@/lib/project-assets/store";
function serializeWorkerError(err) {
    if (err instanceof Error)
        return err.message;
    if (err && typeof err === "object") {
        const row = err;
        if (typeof row.message === "string" && row.message.trim()) {
            const parts = [row.message.trim()];
            if (typeof row.code === "string" && row.code.trim()) {
                parts.push(`code=${row.code.trim()}`);
            }
            if (typeof row.details === "string" && row.details.trim()) {
                parts.push(row.details.trim());
            }
            return parts.join(" · ");
        }
        try {
            return JSON.stringify(err);
        }
        catch {
            return String(err);
        }
    }
    return String(err);
}
function mockCreativeAssetUrl(slot) {
    const isVideo = slot.mediaType === "video" ||
        slot.slotId === "video" ||
        slot.slotId.startsWith("video-");
    if (isVideo) {
        return "https://placehold.co/1280x720/mp4?text=video";
    }
    return `https://placehold.co/800x600/png?text=${encodeURIComponent(slot.slotId)}`;
}
async function persistMockCreativeBatchResult(supabase, projectId, dbJobId, payload) {
    const slots = payload?.slots && payload.slots.length > 0
        ? payload.slots
        : [{ slotId: "hero" }];
    const assets = [];
    for (const slot of slots) {
        const url = mockCreativeAssetUrl(slot);
        await upsertProjectAssetIfAvailable(supabase, {
            projectId,
            slotId: slot.slotId,
            url,
            provider: "mock",
            sourceJobId: dbJobId,
        });
        assets.push({ slotId: slot.slotId, url });
    }
    return { ok: true, mock: true, assets };
}
/**
 * Process a single job. Jobs are only enqueued by our API after user auth (e.g. POST /api/briefs,
 * POST /api/jobs). So the worker only sees job IDs that were already authorized; Redis must be
 * internal (not public) so only our app can enqueue. No user session here—trusted server process.
 */
export async function processJob(data) {
    const { jobId, projectId, type, payload } = data;
    /** DB job row id: same as jobId for first job in a chain; payload.parentJobId for chained jobs. */
    const dbJobId = (payload?.parentJobId ?? jobId);
    console.log("[Worker] Starting job", {
        jobId,
        projectId,
        type,
        dbJobId,
        source: payload?.source ?? null,
    });
    const { createServiceClient } = await import("@/lib/supabase/service-only");
    const supabase = createServiceClient();
    if (!supabase) {
        throw new Error("Supabase service client not configured");
    }
    await assertJobNotCancelled(supabase, dbJobId, "cancelled before start");
    const { data: projectRow } = await supabase
        .from("projects")
        .select("user_id")
        .eq("id", projectId)
        .maybeSingle();
    const userId = projectRow?.user_id ??
        undefined;
    const mockMode = shouldUseMockEngineInWorker(type);
    const mockContext = {
        projectId,
        jobId: dbJobId,
        type,
        seed: getAiMockSeed(),
    };
    if (mockMode) {
        console.log("[Worker][MockEngine] Active", {
            mode: getAiEngineMode(),
            type,
            projectId,
            dbJobId,
        });
    }
    const handlerCtx = {
        supabase: supabase,
        jobId,
        projectId,
        dbJobId,
        userId,
        type,
        payload: payload,
        mockMode,
        mockContext,
    };
    await supabase
        .from("jobs")
        .update({
        status: "processing",
        phase: 0,
        updated_at: new Date().toISOString(),
    })
        .eq("id", dbJobId);
    try {
        let result;
        if (type === "niche_research" || type === "brand_regen") {
            result = await processNicheResearchJob(handlerCtx);
        }
        else if (type === "archetype_suggestion") {
            result = await processArchetypeSuggestionJob(handlerCtx);
        }
        else if (type === "gtm_role_research") {
            result = await processGtmRoleResearchJob(handlerCtx);
        }
        else if (type === "gtm_strategy" || type === "gtm_jtbd_regen") {
            result = await processGtmStrategyJob(handlerCtx);
        }
        else if (type === "content_topic_research") {
            result = await processContentTopicResearchJob(handlerCtx);
        }
        else if (type === "blog_deep_research") {
            result = await processBlogDeepResearchJob(handlerCtx);
        }
        else if (type === "content_strategy") {
            result = await processContentStrategyJob(handlerCtx);
        }
        else if (type === "content_templates") {
            result = await processContentTemplatesJob(handlerCtx);
        }
        else if (type === "content_plan") {
            result = await processContentPlanJob(handlerCtx);
        }
        else if (type === "guidelines") {
            result = await processGuidelinesJob(handlerCtx);
            if (!mockMode) {
                const { enqueueDesignSystemChainAfterGuidelines } = await import("@queue/enqueue-design-system-chain");
                await enqueueDesignSystemChainAfterGuidelines(supabase, projectId, (payload ?? {}));
            }
        }
        else if (type === "compile_design_system") {
            if (mockMode) {
                result = {
                    ok: true,
                    mock: true,
                    tokensCssLength: 512,
                };
            }
            else {
                try {
                    const { processCompileDesignSystemJob } = await import("@queue/handlers/compile-design-system");
                    result = await processCompileDesignSystemJob(projectId);
                }
                catch (compileErr) {
                    const compileError = compileErr instanceof Error
                        ? compileErr.message
                        : String(compileErr);
                    console.warn("[Worker][CompileDesignSystem] failed; chaining DESIGN.md", {
                        projectId,
                        dbJobId,
                        compileError,
                    });
                    result = { ok: false, error: compileError };
                }
            }
            if (!mockMode) {
                const { enqueueStudioDesignMdAfterCompile } = await import("@queue/enqueue-design-system-chain");
                const designMdJobId = await enqueueStudioDesignMdAfterCompile(supabase, projectId, (payload ?? {}));
                if (designMdJobId) {
                    result.designMdJobId = designMdJobId;
                }
            }
        }
        else if (type === "iterate_palette") {
            if (mockMode) {
                result = { ok: true, mock: true, compileJobId: null };
            }
            else {
                const { processIteratePaletteJob } = await import("@queue/handlers/iterate-palette");
                result = await processIteratePaletteJob(projectId, (payload ?? {}));
            }
        }
        else if (type === "creative_batch") {
            if (mockMode) {
                result = await persistMockCreativeBatchResult(supabase, projectId, dbJobId, (payload ?? {}));
            }
            else {
                result = await processCreativeBatchJob(projectId, (payload ?? {}), jobId);
            }
        }
        else if (type === "creative_hero") {
            if (mockMode) {
                result = await persistMockCreativeBatchResult(supabase, projectId, dbJobId, { slots: [{ slotId: "hero" }] });
            }
            else {
                result = await processCreativeBatchJob(projectId, {
                    slots: [{ slotId: "hero", prompt: "Open graph hero image" }],
                }, jobId);
            }
        }
        else if (type === "creative_refine") {
            if (mockMode) {
                const slotId = typeof payload?.slotId ===
                    "string" &&
                    payload.slotId.trim().length > 0
                    ? payload.slotId.trim()
                    : "hero";
                const url = mockCreativeAssetUrl({ slotId });
                await upsertProjectAssetIfAvailable(supabase, {
                    projectId,
                    slotId,
                    url,
                    provider: "mock",
                    sourceJobId: dbJobId,
                });
                result = { ok: true, mock: true, asset: { slotId, url } };
            }
            else {
                result = await processCreativeRefineJob(projectId, (payload ?? {}), jobId);
            }
        }
        else if (type === "studio_design_md") {
            result = await processStudioDesignMdJob(handlerCtx);
            if (!mockMode) {
                const { enqueueStudioBrandMdAfterDesignMd } = await import("@queue/enqueue-design-system-chain");
                const brandMdJobId = await enqueueStudioBrandMdAfterDesignMd(supabase, projectId, (payload ?? {}));
                if (brandMdJobId) {
                    result.brandMdJobId = brandMdJobId;
                }
            }
        }
        else if (type === "studio_brand_md") {
            result = await processStudioBrandMdJob(handlerCtx);
        }
        else if (type === "repo_import") {
            result = await processRepoImportJob(handlerCtx);
        }
        else if (type === "git_publish") {
            result = await processGitPublishJob(handlerCtx);
        }
        else if (type === "logo_batch") {
            result = await processLogoBatchJob(handlerCtx);
        }
        else if (type === "asset_harness") {
            result = await processAssetHarnessJob(handlerCtx);
        }
        else if (type === "studio_rail_suggest_field" ||
            type === "studio_rail_suggest_brief_batch" ||
            type === "studio_rail_score_brief_market") {
            const { processStudioRailSyncJob } = await import("./process-studio-rail-sync-job");
            const http = await processStudioRailSyncJob({
                jobId,
                projectId,
                type,
                payload: payload,
            });
            result = http;
        }
        else {
            result = { stub: true, type, projectId };
        }
        if (result?.chained) {
            await supabase
                .from("jobs")
                .update({ phase: 1, updated_at: new Date().toISOString() })
                .eq("id", dbJobId);
            return result;
        }
        await assertJobNotCancelled(supabase, dbJobId, "cancelled before completion");
        await supabase
            .from("jobs")
            .update({
            status: "completed",
            result,
            phase: null,
            updated_at: new Date().toISOString(),
        })
            .eq("id", dbJobId);
        return result;
    }
    catch (err) {
        const error = serializeWorkerError(err);
        if (error.includes(CANCELLED_BY_USER_MARKER)) {
            console.warn("[Worker] Job cancelled by user", {
                jobId,
                projectId,
                type,
                dbJobId,
                error,
            });
        }
        await supabase
            .from("jobs")
            .update({
            status: error.includes(CANCELLED_BY_USER_MARKER)
                ? "cancelled"
                : "failed",
            error,
            phase: null,
            updated_at: new Date().toISOString(),
        })
            .eq("id", dbJobId);
        throw err;
    }
}
