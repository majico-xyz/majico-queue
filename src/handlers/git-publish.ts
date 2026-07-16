import { buildLandingPublishBundle } from "@/lib/export/landing-publish-bundle";
import { loadProviderAccessToken } from "@/lib/git/load-user-git-credentials";
import type { GitProviderId } from "@/lib/git-providers/types";
import { assertJobNotCancelled } from "../worker-job-cancellation";
import type { WorkerHandlerContext } from "../worker-context";

export type GitPublishTarget = "new_repo" | "existing_repo" | "org_landing";

export type GitPublishPayload = {
  provider: GitProviderId;
  target: GitPublishTarget;
  userId: string;
  elementId?: string;
  html?: string;
  productName?: string;
  owner?: string;
  repo?: string;
  branch?: string;
  orgLandingPath?: string;
};

function buildMockGitPublishResult(
  payload: GitPublishPayload
): Record<string, unknown> {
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

export async function processGitPublishJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const { supabase, projectId, dbJobId, payload, mockMode } = ctx;
  const p = payload as GitPublishPayload | undefined;
  if (!p?.provider || !p.target || !p.userId) {
    throw new Error("git_publish requires provider, target, userId");
  }

  await assertJobNotCancelled(
    supabase as Parameters<typeof assertJobNotCancelled>[0],
    dbJobId,
    "git_publish"
  );

  if (mockMode) {
    return buildMockGitPublishResult(p);
  }

  const { createServiceClient } = await import("@/lib/supabase/service-only");
  const serviceSupabase = createServiceClient();
  if (!serviceSupabase) {
    throw new Error("Service Supabase not configured");
  }

  const token = await loadProviderAccessToken(
    serviceSupabase,
    p.userId,
    p.provider
  );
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

  const productName =
    p.productName?.trim() ||
    (project as { name?: string } | null)?.name?.trim() ||
    "Landing";

  buildLandingPublishBundle({
    html: p.html,
    productName,
    project: (project as Record<string, unknown> | null) ?? {},
  });

  // Real push via git provider adapter is not configured yet (WP4 placeholder).
  throw new Error(
    "git_publish push not configured — set MAJICO_GIT_PUBLISH_ENABLED=1 when provider write adapter ships"
  );
}
