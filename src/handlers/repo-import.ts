import {
  mergePathStateAfterImport,
  scoreRepoDigestCompleteness,
} from "@/lib/agent-paths/registry";
import { createGitProvider } from "@/lib/git-providers/factory";
import { loadProviderAccessToken } from "@/lib/git/load-user-git-credentials";
import { buildRepoDigest } from "@/lib/repo-digest/parse-key-files";
import type { GitProviderId, RepoDigest } from "@/lib/git-providers/types";
import { assertJobNotCancelled } from "../worker-job-cancellation";
import type {
  WorkerHandlerContext,
  WorkerSupabaseClient,
} from "../worker-context";

export type RepoImportPayload = {
  provider: GitProviderId;
  owner: string;
  repo: string;
  ref?: string;
  userId: string;
};

function buildMockRepoImportResult(
  payload: RepoImportPayload
): Record<string, unknown> {
  return {
    ok: true,
    mock: true,
    digest: {
      provider: payload.provider,
      owner: payload.owner,
      repo: payload.repo,
      ref: payload.ref ?? "main",
      files: [{ path: "README.md", kind: "readme" }],
      parsed: {
        productName: payload.repo,
        oneLiner: `Mock import for ${payload.owner}/${payload.repo}`,
      },
    },
    completenessScore: 25,
  };
}

export async function processRepoImportJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const { supabase, projectId, dbJobId, payload, mockMode } = ctx;
  const p = payload as RepoImportPayload | undefined;
  if (!p?.provider || !p.owner || !p.repo || !p.userId) {
    throw new Error("repo_import requires provider, owner, repo, userId");
  }

  await assertJobNotCancelled(
    supabase as Parameters<typeof assertJobNotCancelled>[0],
    dbJobId,
    "repo_import"
  );

  if (mockMode) {
    const mockResult = buildMockRepoImportResult(p);
    const mockDigest: RepoDigest = {
      provider: p.provider,
      owner: p.owner,
      repo: p.repo,
      ref: p.ref ?? "main",
      files: [{ path: "README.md", kind: "readme" }],
      parsed: {
        productName: p.repo,
        oneLiner: `Mock import for ${p.owner}/${p.repo}`,
      },
    };
    await persistRepoImport(supabase, projectId, dbJobId, p, {
      digest: mockDigest,
      completenessScore: 25,
    });
    return { ...mockResult, digest: mockDigest };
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

  const adapter = createGitProvider(p.provider, {
    githubInstallationToken: p.provider === "github" ? token : undefined,
    gitlabAccessToken: p.provider === "gitlab" ? token : undefined,
  });

  const ref = p.ref?.trim() || "main";
  const digest = await buildRepoDigest({
    adapter,
    owner: p.owner,
    repo: p.repo,
    ref,
  });
  const completenessScore = scoreRepoDigestCompleteness(digest);

  await persistRepoImport(supabase, projectId, dbJobId, p, {
    digest,
    completenessScore,
  });

  return { ok: true, digest, completenessScore };
}

async function persistRepoImport(
  supabase: WorkerSupabaseClient,
  projectId: string,
  jobId: string,
  payload: RepoImportPayload,
  input: { digest: RepoDigest; completenessScore: number }
): Promise<void> {
  const { digest, completenessScore } = input;
  const parsed = digest.parsed ?? {};
  const pathState = mergePathStateAfterImport("repo_import", digest);

  await supabase.from("repo_import_snapshots").insert({
    project_id: projectId,
    job_id: jobId,
    provider: payload.provider,
    owner: payload.owner,
    repo: payload.repo,
    ref: payload.ref ?? "main",
    digest,
    completeness_score: completenessScore,
  });

  await supabase.from("project_git_links").insert({
    project_id: projectId,
    provider: payload.provider,
    owner: payload.owner,
    repo: payload.repo,
    default_branch: payload.ref ?? "main",
    link_type: "source",
    updated_at: new Date().toISOString(),
  });

  const projectPatch: Record<string, unknown> = {
    agent_path: "repo_import",
    path_state: pathState,
    updated_at: new Date().toISOString(),
  };
  if (parsed.productName) projectPatch.name = parsed.productName;
  if (parsed.brandStory) projectPatch.brand_story = parsed.brandStory;
  if (parsed.paletteTokens) projectPatch.palette_tokens = parsed.paletteTokens;
  if (parsed.headingFont) projectPatch.heading_font = parsed.headingFont;
  if (parsed.bodyFont) projectPatch.body_font = parsed.bodyFont;

  await supabase.from("projects").update(projectPatch).eq("id", projectId);

  await supabase.from("briefs").insert({
    project_id: projectId,
    product_name: parsed.productName ?? payload.repo,
    one_liner: parsed.oneLiner ?? null,
    audience: parsed.audience ?? null,
    raw: {
      source: "repo_import",
      digestSummary: digest.files.map((f) => f.path),
    },
  });
}
