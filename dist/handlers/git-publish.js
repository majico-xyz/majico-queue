import { buildLandingPublishBundle } from "@/lib/export/landing-publish-bundle";
import { loadProviderAccessToken } from "@/lib/git/load-user-git-credentials";
import { assertJobNotCancelled } from "../worker-job-cancellation";
function buildMockGitPublishResult(payload) {
    return {
        ok: true,
        mock: true,
        target: payload.target,
        provider: payload.provider,
        owner: payload.owner ?? "mock-owner",
        repo: payload.repo ?? "mock-landing",
        branch: payload.branch ?? "main",
        files: ["index.html", "design-tokens.css", "manifest.json"],
    };
}
export async function processGitPublishJob(ctx) {
    const { supabase, projectId, dbJobId, payload, mockMode } = ctx;
    const p = payload;
    if (!p?.provider || !p.target || !p.userId) {
        throw new Error("git_publish requires provider, target, userId");
    }
    await assertJobNotCancelled(supabase, dbJobId, "git_publish");
    if (mockMode) {
        return buildMockGitPublishResult(p);
    }
    const { createServiceClient } = await import("@/lib/supabase/service-only");
    const serviceSupabase = createServiceClient();
    if (!serviceSupabase) {
        throw new Error("Service Supabase not configured");
    }
    const token = await loadProviderAccessToken(serviceSupabase, p.userId, p.provider);
    if (!token) {
        throw new Error(`${p.provider} not connected — connect in /connect first`);
    }
    if (!p.html?.trim()) {
        throw new Error("git_publish requires html content");
    }
    const { data: project } = await serviceSupabase
        .from("projects")
        .select("name, heading_font, body_font, palette_tokens, design_tokens_json")
        .eq("id", projectId)
        .maybeSingle();
    const productName = p.productName?.trim() ||
        project?.name?.trim() ||
        "Landing";
    buildLandingPublishBundle({
        html: p.html,
        productName,
        project: project ?? {},
    });
    // Real push via git provider adapter is not configured yet (WP4 placeholder).
    throw new Error("git_publish push not configured — set MAJICO_GIT_PUBLISH_ENABLED=1 when provider write adapter ships");
}
