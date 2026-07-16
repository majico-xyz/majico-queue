import { runHarness } from "@/lib/studio/asset-harness";

import { createServiceClient } from "@/lib/supabase/server";

import type { WorkerHandlerContext } from "../worker-context";

/**

 * Handles `asset_harness` worker jobs — runs ResearchLayer + skill backend dispatch.

 */

export async function processAssetHarnessJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const { projectId, jobId, payload } = ctx;

  const skillId =
    typeof payload?.skillId === "string" ? payload.skillId.trim() : "";

  if (!skillId) {
    throw new Error("asset_harness job requires payload.skillId");
  }

  const elementId =
    typeof payload?.elementId === "string" ? payload.elementId : null;

  const flowGroupId =
    typeof payload?.flowGroupId === "string" ? payload.flowGroupId : null;

  const researchContext =
    payload?.researchContext &&
    typeof payload.researchContext === "object" &&
    !Array.isArray(payload.researchContext)
      ? (payload.researchContext as Record<string, unknown>)
      : undefined;

  const service = createServiceClient();

  const supabase = service ?? ctx.supabase;

  const result = await runHarness(
    skillId,

    {
      projectId,

      skillId,

      jobId,

      elementId,

      flowGroupId,

      params:
        payload?.params && typeof payload.params === "object"
          ? (payload.params as Record<string, unknown>)
          : undefined,

      researchContext: researchContext as Parameters<
        typeof runHarness
      >[1]["researchContext"],

      userEmail:
        typeof payload?.userEmail === "string" ? payload.userEmail : null,

      forceResearchRefresh: payload?.forceResearchRefresh === true,
    },

    {
      supabase: supabase as Parameters<typeof runHarness>[2] extends
        { supabase?: infer S } | undefined
        ? S
        : never,

      skipDedup: true,

      enqueue: true,
    }
  );

  return {
    ok: true,

    skillId: result.skillId,

    deduped: result.deduped ?? false,

    async: result.async ?? false,

    pipelineJobType: result.pipelineJobType ?? null,

    snapshotId: result.snapshotId ?? null,

    scopeChain: result.scopeChain ?? [],

    backend: result.backend ?? null,

    researchQueryCount: result.researchBundle?.queryCount ?? 0,

    researchDegraded: result.researchBundle?.degraded ?? false,

    renderResult: result.renderResult ?? null,
  };
}
