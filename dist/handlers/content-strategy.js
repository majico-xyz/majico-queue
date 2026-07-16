import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildMockContentStrategy, buildMockTopicResearch, } from "@/lib/ai/mock-engine/builders";
import { CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS, withTimeout, } from "../worker-timeouts";
import { buildBrandBrief, buildBrandContextForContent, } from "@/lib/content-strategy/brand-brief";
import { SCRATCH_BENCHMARK_FAST_CONTENT_PLATFORMS, resolveScratchBenchmarkFastFromPayload, } from "@/lib/qa/scratch-benchmark-fast";
export async function processContentStrategyJob(ctx) {
    const { supabase: supabaseClient, mockMode, mockContext, projectId, jobId, dbJobId, userId, payload, } = ctx;
    const supabase = ctx.supabase;
    let result;
    if (mockMode) {
        const pipeline = payload &&
            typeof payload.pipeline === "string"
            ? String(payload.pipeline)
            : null;
        const benchmarkFast = resolveScratchBenchmarkFastFromPayload(payload);
        const topicResearch = buildMockTopicResearch(mockContext);
        const strategy = buildMockContentStrategy(mockContext);
        await supabase
            .from("projects")
            .update({
            content_strategy_snapshot: {
                ...strategy,
                topicResearchSummary: topicResearch.summary,
                topicResearchTopics: topicResearch.topics,
            },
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
                },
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
                },
                updated_at: new Date().toISOString(),
            })
                .eq("id", projectId);
        }
        result = { ok: true, pipeline: pipeline ?? undefined, mock: true };
    }
    else {
        const { generateContentStrategy } = await import("@/lib/content-strategy/generate");
        const { runTopicResearch } = await import("@/lib/content-plan/topic-research");
        const pipeline = payload &&
            typeof payload.pipeline === "string"
            ? String(payload.pipeline)
            : null;
        const benchmarkFast = resolveScratchBenchmarkFastFromPayload(payload);
        const startDate = payload &&
            typeof payload.startDate === "string"
            ? String(payload.startDate)
            : undefined;
        const { data: project } = await supabase
            .from("projects")
            .select("brand_story, competitive_positioning, brand_tones, gtm_blueprint, primary_archetype, secondary_archetype, top_competitors, content_strategy_snapshot")
            .eq("id", projectId)
            .maybeSingle();
        const { data: briefs } = await supabase
            .from("briefs")
            .select("product_name, niche_keywords")
            .eq("project_id", projectId)
            .order("created_at", { ascending: false })
            .limit(1);
        const productName = briefs?.[0]?.product_name ??
            "Brand";
        const nicheKeywords = briefs?.[0]
            ?.niche_keywords ?? [];
        const brandBrief = project
            ? (buildBrandContextForContent({ ...project, product_name: productName }, productName) ??
                buildBrandBrief(project, productName) ??
                `Product: ${productName}`)
            : `Product: ${productName}`;
        const focus = payload && typeof payload.focus === "string"
            ? String(payload.focus)
            : undefined;
        const gtmContext = payload &&
            typeof payload.gtmContext === "object"
            ? payload.gtmContext
            : undefined;
        const gtmBlueprint = project
            ?.gtm_blueprint;
        const existingSnapshot = project?.content_strategy_snapshot;
        let topicResearch = existingSnapshot?.topicResearchSummary ?? "";
        let topicResearchTopics = Array.isArray(existingSnapshot?.topicResearchTopics)
            ? existingSnapshot.topicResearchTopics
            : [];
        let jtbdSummary = "";
        if (gtmBlueprint) {
            if (topicResearchTopics.length === 0) {
                try {
                    console.log("[Worker][ContentStrategy] Running topic research (no saved topics yet)");
                    const topCompetitors = project
                        ?.top_competitors;
                    const competitorNames = Array.isArray(topCompetitors)
                        ? topCompetitors
                            .map((c) => typeof c === "string" ? c : c?.name)
                            .filter((n) => typeof n === "string" && n.length > 0)
                        : [];
                    const tr = await runWithUsageContext({
                        projectId,
                        jobId,
                        userId,
                        step: "content",
                        substep: "content_topic_research",
                    }, () => runTopicResearch(gtmBlueprint.targetMarket ?? "", gtmBlueprint.positioning ?? "", nicheKeywords, { productName, competitors: competitorNames }));
                    topicResearch = tr.summary;
                    topicResearchTopics = tr.topics ?? [];
                    console.log(`[Worker][ContentStrategy] Topic research done: ${topicResearchTopics.length} topics`);
                }
                catch (err) {
                    console.warn("[Worker][ContentStrategy] Topic research failed, continuing without it:", err instanceof Error ? err.message : String(err));
                }
            }
            else {
                console.log(`[Worker][ContentStrategy] Using saved topic research (${topicResearchTopics.length} topics)`);
            }
            if (gtmBlueprint.jtbd) {
                const j = gtmBlueprint.jtbd;
                jtbdSummary = [
                    j.focusJob ? `Focus job: ${j.focusJob}` : "",
                    j.jobPerformer ? `Job performer: ${j.jobPerformer}` : "",
                    ...(j.jobStories ?? []).map((s) => `When ${s.when}, I want to ${s.wantTo}, so I can ${s.soICan}`),
                    ...(j.successCriteria ?? []).map((c) => `Success: ${c}`),
                ]
                    .filter(Boolean)
                    .join("\n")
                    .slice(0, 1500);
            }
        }
        console.log(`[Worker][ContentStrategy] Injecting into generateContentStrategy: topicResearch string length=${topicResearch.length} (deduped topics list + snippet block; see above for deduped topics only), jtbdSummary length=${jtbdSummary.length}`);
        const strategy = await runWithUsageContext({ projectId, jobId: dbJobId, userId }, () => generateContentStrategy(brandBrief, focus, gtmContext, {
            topicResearch,
            jtbdSummary,
        }));
        if (!strategy) {
            throw new Error("generateContentStrategy returned null");
        }
        // Log generated content strategy for visibility in worker logs
        console.log("[Worker][ContentStrategy] ---------- Generated strategy ----------");
        console.log("[Worker][ContentStrategy] contentPillars:", JSON.stringify(strategy.contentPillars, null, 2));
        console.log("[Worker][ContentStrategy] cadence:", JSON.stringify(strategy.cadence, null, 2));
        console.log("[Worker][ContentStrategy] toneNotes:", strategy.toneNotes ?? "(none)");
        if (strategy.contentBuckets &&
            Array.isArray(strategy.contentBuckets) &&
            strategy.contentBuckets.length > 0) {
            console.log("[Worker][ContentStrategy] contentBuckets:", strategy.contentBuckets.length);
            strategy.contentBuckets.forEach((b, i) => {
                console.log(`  [${i + 1}] ${b.name} | pillar=${b.pillar} | ${b.funnelStage} | ${b.mixCategory}`);
                console.log(`      ${(b.description ?? "").slice(0, 120)}${(b.description ?? "").length > 120 ? "…" : ""}`);
            });
        }
        else {
            console.log("[Worker][ContentStrategy] contentBuckets: (none)");
        }
        console.log("[Worker][ContentStrategy] postIdeas:", strategy.postIdeas?.length ?? 0);
        (strategy.postIdeas ?? []).forEach((p, i) => {
            const desc = typeof p.description === "string"
                ? p.description.slice(0, 100) +
                    (p.description.length > 100 ? "…" : "")
                : "";
            console.log(`  [${i + 1}] "${p.title ?? ""}" | ${p.channel ?? "—"} | week ${p.week ?? "—"} | ${p.format ?? "text"}`);
            if (desc)
                console.log(`      ${desc}`);
        });
        console.log("[Worker][ContentStrategy] ---------- End generated strategy ----------");
        await supabase
            .from("projects")
            .update({
            content_strategy_snapshot: {
                ...strategy,
                topicResearchSummary: topicResearch,
                topicResearchTopics,
            },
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
            const { generatePlatformTemplates, generateHtmlTemplateForAsset, PLATFORM_CONTENT_TYPES, } = await import("@/lib/content-templates/generate");
            const gtmAny = gtmBlueprint;
            const allPlatforms = Object.keys(PLATFORM_CONTENT_TYPES);
            const allowed = new Set();
            if (benchmarkFast) {
                for (const platform of SCRATCH_BENCHMARK_FAST_CONTENT_PLATFORMS) {
                    allowed.add(platform);
                }
            }
            else {
                // Always include our core platforms.
                allowed.add("LinkedIn");
                allowed.add("X");
                (gtmAny?.supportingChannels ?? []).forEach((ch) => {
                    if (typeof ch === "string" && allPlatforms.includes(ch))
                        allowed.add(ch);
                });
            }
            const templatesAll = await runWithUsageContext({ projectId, jobId: dbJobId, userId }, () => generatePlatformTemplates(gtmAny, strategy));
            if (!templatesAll) {
                throw new Error("generatePlatformTemplates returned null");
            }
            const templates = Array.isArray(templatesAll)
                ? templatesAll.filter((t) => {
                    const p = t?.platform;
                    return typeof p === "string" ? allowed.has(p) : true;
                })
                : [];
            const htmlTemplates = [];
            for (const platform of allPlatforms) {
                if (!allowed.has(platform))
                    continue;
                const types = PLATFORM_CONTENT_TYPES[platform] ?? [];
                for (const contentType of types) {
                    try {
                        const htmlTemplate = await runWithUsageContext({ projectId, jobId: dbJobId, userId }, () => generateHtmlTemplateForAsset(gtmAny, strategy, platform, contentType));
                        if (htmlTemplate)
                            htmlTemplates.push(htmlTemplate);
                    }
                    catch {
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
                },
                updated_at: new Date().toISOString(),
            })
                .eq("id", projectId);
            await supabase
                .from("jobs")
                .update({ phase: 2, updated_at: new Date().toISOString() })
                .eq("id", dbJobId);
            // Phase 2: generate content plan snapshot.
            const { generateContentPlanSnapshot } = await import("@/lib/content-plan/generate");
            const { ensurePlatformTemplates } = await import("@/lib/content-templates/ensure");
            const templatesSnapshot = await withTimeout(ensurePlatformTemplates(projectId, {
                includeHtml: false,
            }), CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS, `content_plan ensure templates timed out after ${Math.round(CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS / 1000)}s`);
            if (!templatesSnapshot) {
                throw new Error("Failed to ensure platform templates");
            }
            const plan = await runWithUsageContext({
                projectId,
                jobId: dbJobId,
                userId,
                step: "content",
                substep: "content_plan",
            }, () => generateContentPlanSnapshot(gtmAny, strategy, templatesSnapshot, {
                topicResearch: topicResearch || undefined,
                topicResearchTopics: topicResearchTopics.length
                    ? topicResearchTopics
                    : undefined,
                jtbdSummary: jtbdSummary || undefined,
                productName,
                startDate,
            }));
            if (!plan) {
                throw new Error("generateContentPlanSnapshot returned null");
            }
            await supabase
                .from("projects")
                .update({
                content_plan_snapshot: plan,
                updated_at: new Date().toISOString(),
            })
                .eq("id", projectId);
        }
        result = { ok: true, pipeline: pipeline ?? undefined };
    }
    return result;
}
