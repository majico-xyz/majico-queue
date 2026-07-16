import { generateStudioRailBriefBatchSuggestions, missingStudioBrandProfileBatchFieldIds, } from "@/lib/llm/studio-rail-brief-batch-suggest";
import { generateStudioRailFieldSuggestion, isSuggestableRailFieldId, } from "@/lib/llm/studio-rail-field-suggest";
import { runWithUsageContext } from "@/lib/llm/usage.server";
import { runCompetitiveDensityScan } from "@/lib/market/run-competitive-density-scan";
import { sanitizeStudioRailAlreadyTried, sanitizeStudioRailAlreadyTriedByField, sanitizeStudioRailRequestValues, } from "@/lib/studio/studio-rail-request-body";
function parseBriefSnapshot(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return undefined;
    const o = raw;
    return {
        productName: typeof o.productName === "string" ? o.productName : undefined,
        oneLiner: typeof o.oneLiner === "string" ? o.oneLiner : undefined,
        audience: typeof o.audience === "string" ? o.audience : undefined,
        nicheKeywordsCsv: typeof o.nicheKeywordsCsv === "string" ? o.nicheKeywordsCsv : undefined,
    };
}
function parseMergedBrief(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return null;
    const o = raw;
    const niche = o.niche_keywords;
    return {
        product_name: typeof o.product_name === "string" ? o.product_name : null,
        one_liner: typeof o.one_liner === "string" ? o.one_liner : null,
        audience: typeof o.audience === "string" ? o.audience : null,
        niche_keywords: Array.isArray(niche)
            ? niche.filter((e) => typeof e === "string")
            : null,
    };
}
async function runSuggestField(args) {
    const { jobId, projectId, payload } = args;
    const userId = typeof payload.userId === "string" && payload.userId.trim()
        ? payload.userId.trim()
        : null;
    if (!userId) {
        return {
            studioRailResponse: { status: 500, body: { error: "Internal error" } },
        };
    }
    const fieldIdRaw = typeof payload.fieldId === "string" ? payload.fieldId.trim() : "";
    if (!fieldIdRaw) {
        return {
            studioRailResponse: { status: 400, body: { error: "Missing fieldId" } },
        };
    }
    if (!isSuggestableRailFieldId(fieldIdRaw)) {
        return {
            studioRailResponse: {
                status: 400,
                body: { error: `Unsupported fieldId: ${fieldIdRaw}` },
            },
        };
    }
    const values = sanitizeStudioRailRequestValues(payload.values);
    const alreadyTried = sanitizeStudioRailAlreadyTried(payload.alreadyTried);
    const briefSnapshot = parseBriefSnapshot(payload.briefSnapshot);
    const suggestion = await runWithUsageContext({ projectId, userId, jobId }, () => generateStudioRailFieldSuggestion({
        fieldId: fieldIdRaw,
        values,
        alreadyTried,
        briefSnapshot,
    }));
    if (!suggestion) {
        return {
            studioRailResponse: {
                status: 503,
                body: { error: "Suggestion unavailable" },
            },
        };
    }
    return {
        studioRailResponse: { status: 200, body: { suggestion } },
    };
}
async function runSuggestBriefBatch(args) {
    const { jobId, projectId, payload } = args;
    const userId = typeof payload.userId === "string" && payload.userId.trim()
        ? payload.userId.trim()
        : null;
    if (!userId) {
        return {
            studioRailResponse: { status: 500, body: { error: "Internal error" } },
        };
    }
    const values = sanitizeStudioRailRequestValues(payload.values);
    const alreadyTriedByField = sanitizeStudioRailAlreadyTriedByField(payload.alreadyTriedByField);
    const briefSnapshot = parseBriefSnapshot(payload.briefSnapshot);
    const scanRaw = values["market-reality-scan"];
    const marketScanAfterSubmit = scanRaw === "true" ||
        (Array.isArray(scanRaw) && scanRaw.some((s) => s === "true"));
    const fields = await runWithUsageContext({ projectId, userId, jobId }, () => generateStudioRailBriefBatchSuggestions({
        values,
        alreadyTriedByField,
        briefSnapshot,
        marketScanAfterSubmit: Boolean(marketScanAfterSubmit),
    }));
    if (!fields) {
        return {
            studioRailResponse: {
                status: 503,
                body: { error: "Batch suggestion unavailable", fields: {} },
            },
        };
    }
    const missingFieldIds = missingStudioBrandProfileBatchFieldIds(fields);
    const partial = missingFieldIds.length > 0;
    const body = {
        fields,
        partial,
        ...(partial ? { missingFieldIds } : {}),
    };
    return { studioRailResponse: { status: 200, body } };
}
async function runScoreBriefMarket(args) {
    const { jobId, projectId, payload } = args;
    const userId = typeof payload.userId === "string" && payload.userId.trim()
        ? payload.userId.trim()
        : null;
    if (!userId) {
        return {
            studioRailResponse: { status: 500, body: { error: "Internal error" } },
        };
    }
    const merged = parseMergedBrief(payload.mergedBrief);
    if (!merged) {
        return {
            studioRailResponse: { status: 500, body: { error: "Internal error" } },
        };
    }
    const result = await runWithUsageContext({ projectId, userId, jobId }, () => runCompetitiveDensityScan(merged));
    return {
        studioRailResponse: {
            status: 200,
            body: { result },
        },
    };
}
/**
 * Runs OpenAI / market-scan work for Studio rail Bull jobs (`studio_rail_*`).
 * Returns an HTTP-shaped envelope consumed by routes after `waitUntilFinished`.
 *
 * @param jobId - Bull `MajicoJobData.jobId` (usage context).
 * @param projectId - Project scope for usage + RLS-aligned attribution.
 * @param type - One of the `studio_rail_*` job types.
 * @param payload - Serialized, JSON-safe fields from the API route.
 */
export async function processStudioRailSyncJob(args) {
    const { jobId, projectId, type, payload } = args;
    const p = payload ?? {};
    if (type === "studio_rail_suggest_field") {
        return runSuggestField({ jobId, projectId, payload: p });
    }
    if (type === "studio_rail_suggest_brief_batch") {
        return runSuggestBriefBatch({ jobId, projectId, payload: p });
    }
    if (type === "studio_rail_score_brief_market") {
        return runScoreBriefMarket({ jobId, projectId, payload: p });
    }
    return {
        studioRailResponse: {
            status: 500,
            body: { error: "Unknown studio rail job type" },
        },
    };
}
