import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildMockLogoSvg } from "@/lib/ai/mock-engine/builders";
import { LOGO_BATCH_TARGET_COUNT } from "@/lib/logo/constants";
import { resolveLogoBatchTargetCount } from "@/lib/logo/batch-size";
import { getLogoGenUnavailableReason } from "@/lib/logo/provider";
import { normalizeLogoCanvasNodeId, normalizeLogoFlowId, } from "@/lib/studio/logo-flow-scope";
import { enqueueLogoRateLimitedTask } from "../logo-rate-limit";
async function incrementLogoBatchCount(supabase, projectId) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
        const { data: currentProject, error: readError } = await supabase
            .from("projects")
            .select("logo_batches_generated")
            .eq("id", projectId)
            .single();
        if (readError)
            throw new Error(readError.message);
        const currentBatches = Number(currentProject
            ?.logo_batches_generated ?? 0);
        const next = currentBatches + 1;
        const { data: updated, error: writeError } = await supabase
            .from("projects")
            .update({
            logo_batches_generated: next,
            updated_at: new Date().toISOString(),
        })
            .eq("id", projectId)
            .eq("logo_batches_generated", currentBatches)
            .select("logo_batches_generated")
            .maybeSingle();
        if (writeError)
            throw new Error(writeError.message);
        if (updated) {
            return Number(updated.logo_batches_generated) || next;
        }
    }
    throw new Error("Concurrent logo batch updates detected; please retry.");
}
export async function processLogoBatchJob(ctx) {
    const { supabase: supabaseClient, mockMode, mockContext, projectId, jobId, dbJobId, userId, payload, } = ctx;
    const supabase = supabaseClient;
    let result;
    if (mockMode) {
        const logoFlowId = normalizeLogoFlowId(typeof payload?.flowId === "string"
            ? payload.flowId
            : undefined);
        const logoCanvasNodeId = normalizeLogoCanvasNodeId(typeof payload?.logoCanvasNodeId ===
            "string"
            ? payload.logoCanvasNodeId
            : undefined);
        const targetLogoCount = resolveLogoBatchTargetCount({
            payload: payload,
            maxBatchSize: LOGO_BATCH_TARGET_COUNT,
        });
        let generatedCount = 0;
        for (let i = 0; i < targetLogoCount; i += 1) {
            const svg = buildMockLogoSvg(mockContext, i);
            const { error } = await supabase.from("project_generated_logos").insert({
                project_id: projectId,
                svg,
                flow_id: logoFlowId,
                logo_canvas_node_id: logoCanvasNodeId,
            });
            if (!error)
                generatedCount += 1;
        }
        await incrementLogoBatchCount(supabase, projectId);
        result = { generatedCount, mock: true };
    }
    else {
        const MAX_SVG_BYTES = 50 * 1024;
        const logoFlowId = normalizeLogoFlowId(typeof payload?.flowId === "string"
            ? payload.flowId
            : undefined);
        const logoCanvasNodeId = normalizeLogoCanvasNodeId(typeof payload?.logoCanvasNodeId ===
            "string"
            ? payload.logoCanvasNodeId
            : undefined);
        const targetLogoCount = resolveLogoBatchTargetCount({
            payload: payload,
            maxBatchSize: LOGO_BATCH_TARGET_COUNT,
        });
        console.log("[Worker][LogoBatch] step: start", {
            jobId,
            projectId,
            targetLogoCount,
            logoFlowId,
        });
        const { data: project } = await supabase
            .from("projects")
            .select("brand_story, competitive_positioning, primary_archetype, secondary_archetype, brand_tones, niche_intent")
            .eq("id", projectId)
            .single();
        const { data: briefs } = await supabase
            .from("briefs")
            .select("product_name")
            .eq("project_id", projectId)
            .order("created_at", { ascending: false })
            .limit(1);
        const productName = briefs?.[0]?.product_name ??
            "Brand";
        const primary = project?.primary_archetype ?? "everyman";
        const secondary = project?.secondary_archetype ?? null;
        console.log("[Worker][LogoBatch] step: project_context", {
            jobId,
            projectId,
            primary,
            secondary,
            hasBrandStory: typeof project?.brand_story === "string" &&
                project.brand_story.length > 0,
            hasPositioning: typeof project?.competitive_positioning === "string" &&
                project.competitive_positioning.length > 0,
        });
        const { getReferencesForArchetypes } = await import("@/lib/logo/generate");
        console.log("[Worker][LogoBatch] step: fetch_references start", {
            jobId,
            projectId,
        });
        const brandTones = Array.isArray(project?.brand_tones)
            ? project.brand_tones
                .map((t) => (typeof t === "string" ? t.trim() : ""))
                .filter(Boolean)
            : [];
        const references = await getReferencesForArchetypes(supabase, {
            primaryArchetype: primary,
            secondaryArchetype: secondary,
            brandTones,
            nicheIntent: project?.niche_intent ?? null,
            brandStory: project?.brand_story ?? null,
        }, 12);
        console.log("[Worker][LogoBatch] step: fetch_references done", {
            jobId,
            projectId,
            referencesCount: Array.isArray(references) ? references.length : 0,
        });
        const brandContext = {
            productName,
            brandStory: project?.brand_story ?? null,
            positioning: project?.competitive_positioning ?? null,
            primaryArchetype: primary,
            secondaryArchetype: secondary,
        };
        let generatedCount = 0;
        let lastGenError;
        console.log("[Worker][LogoBatch] step: generate_loop start", {
            jobId,
            projectId,
        });
        for (let i = 0; i < targetLogoCount; i++) {
            const waitStartedAt = Date.now();
            const genResult = await enqueueLogoRateLimitedTask(async () => {
                const waitedMs = Date.now() - waitStartedAt;
                if (waitedMs > 200) {
                    console.log("[Worker][LogoBatch] quiver_wait", {
                        jobId,
                        projectId,
                        attempt: i + 1,
                        waitedMs,
                        logoCanvasNodeId,
                    });
                }
                const refOffset = i % Math.max(references.length, 1);
                const refSlice = references.length > 0
                    ? [
                        ...references.slice(refOffset),
                        ...references.slice(0, refOffset),
                    ].slice(0, 5)
                    : references;
                const { generateLogoSvgDetailed } = await import("@/lib/logo/generate");
                return runWithUsageContext({ projectId, jobId, userId }, () => generateLogoSvgDetailed(brandContext, refSlice, i));
            });
            if (!genResult.svg) {
                lastGenError = genResult.error ?? getLogoGenUnavailableReason();
                continue;
            }
            const logoSvg = genResult.svg;
            const svgTrimmed = logoSvg.slice(0, MAX_SVG_BYTES);
            const { error: insertErr } = await supabase
                .from("project_generated_logos")
                .insert({
                project_id: projectId,
                svg: svgTrimmed,
                flow_id: logoFlowId,
                logo_canvas_node_id: logoCanvasNodeId,
            });
            if (!insertErr)
                generatedCount++;
            if ((i + 1) % 5 === 0 || i === targetLogoCount - 1) {
                console.log("[Worker][LogoBatch] step: generate_loop progress", {
                    jobId,
                    projectId,
                    attempt: i + 1,
                    generatedCount,
                });
            }
        }
        if (generatedCount === 0) {
            const message = lastGenError ??
                getLogoGenUnavailableReason() ??
                "Logo generation produced no SVGs.";
            console.error("[Worker][LogoBatch] step: failed", {
                jobId,
                projectId,
                message,
            });
            throw new Error(message);
        }
        const logoBatchesGenerated = await incrementLogoBatchCount(supabase, projectId);
        result = { generatedCount };
        console.log("[Worker][LogoBatch] step: done", {
            jobId,
            projectId,
            generatedCount,
            logoBatchesGenerated,
        });
    }
    return result;
}
