import { runWithUsageContext } from "@/lib/llm/usage.server";
import { buildGtmBrandBrief } from "@/lib/gtm/brand-brief";
import { resolveStudioOperatingMode } from "@/lib/studio/studio-operating-mode";
import type { WorkerHandlerContext } from "../worker-context";
export async function processGtmRoleResearchJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const {
    supabase: supabaseClient,
    mockMode,
    mockContext,
    projectId,
    jobId,
    dbJobId,
    userId,
    payload,
  } = ctx;
  const supabase = supabaseClient as any;
  let result: Record<string, unknown>;
  if (mockMode) {
    const snapshot = {
      queriesUsed: ["mock role demand query", "mock role pain query"],
      candidates: [
        {
          role: "Founder-operator",
          confidence: 0.84,
          rationale:
            "Deterministic mock role selected to keep UI interactions stable.",
        },
      ],
    };
    await supabase
      .from("projects")
      .update({
        gtm_role_research_snapshot: snapshot as unknown as Record<
          string,
          unknown
        >,
        gtm_primary_role: "Founder-operator",
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    result = snapshot;
  } else {
    const { runGtmRoleResearch } = await import("@/lib/gtm/role-research");
    const { runGtmRoleMarketResearch } = await import("@/lib/gtm/role-market");
    const { data: project } = await supabase
      .from("projects")
      .select(
        "brand_story, competitive_positioning, brand_tones, studio_guidance"
      )
      .eq("id", projectId)
      .maybeSingle();
    const { data: briefs } = await supabase
      .from("briefs")
      .select("product_name, audience, raw")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1);

    const productName =
      (briefs?.[0] as { product_name?: string } | undefined)?.product_name ??
      "Brand";
    const audience =
      (briefs?.[0] as { audience?: string | null } | undefined)?.audience ??
      undefined;
    const operatingMode = resolveStudioOperatingMode({
      studioGuidance: (project as { studio_guidance?: unknown } | null)
        ?.studio_guidance,
      briefRaw: (briefs?.[0] as { raw?: unknown } | undefined)?.raw,
    });

    const roleFromPayload =
      payload && typeof (payload as { role?: unknown }).role === "string"
        ? (payload as { role: string }).role.trim()
        : "";

    if (roleFromPayload) {
      // Single-role market validation (manual trigger from GTM step).
      const nicheContext = `${productName} – ${audience ?? ""}`.trim();
      const snapshot = await runWithUsageContext(
        {
          projectId,
          jobId,
          userId,
          step: "gtm",
          substep: "gtm_role_market",
        },
        () => runGtmRoleMarketResearch(roleFromPayload, nicheContext)
      );
      if (snapshot) {
        await supabase
          .from("projects")
          .update({
            gtm_primary_role: roleFromPayload,
            gtm_role_market_snapshot: snapshot as unknown as Record<
              string,
              unknown
            >,
            updated_at: new Date().toISOString(),
          })
          .eq("id", projectId);
        result = snapshot as unknown as Record<string, unknown>;
      } else {
        result = {};
      }
    } else {
      // Full GTM role research (automatic run).
      const brandBrief = project
        ? buildGtmBrandBrief(
            project as {
              brand_story?: string | null;
              competitive_positioning?: string | null;
              brand_tones?: unknown;
              competitor_dimensions?: unknown;
            },
            productName
          )
        : `Product: ${productName}`;

      const snapshot = await runWithUsageContext(
        {
          projectId,
          jobId,
          userId,
          step: "gtm",
          substep: "gtm_role_research",
        },
        () =>
          runGtmRoleResearch(brandBrief, productName, audience, operatingMode)
      );

      const resolved =
        snapshot ?? ({ queriesUsed: [] as string[], candidates: [] } as const);

      await supabase
        .from("projects")
        .update({
          gtm_role_research_snapshot: resolved as unknown as Record<
            string,
            unknown
          >,
          updated_at: new Date().toISOString(),
        })
        .eq("id", projectId);

      result = resolved as unknown as Record<string, unknown>;
    }
  }
  return result;
}
