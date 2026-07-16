import { runWithUsageContext } from "@/lib/llm/usage.server";
import { runNicheResearch } from "@/lib/search/niche-research";
import type { WorkerHandlerContext } from "../worker-context";
export async function processArchetypeSuggestionJob(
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
    result = {
      primary: "sage",
      secondary: "creator",
      rationale:
        "Mock mode suggests a clarity-first archetype pairing for deterministic UX testing.",
    };
  } else {
    const { data: brief } = await supabase
      .from("briefs")
      .select("product_name, one_liner, audience, niche_keywords")
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    const suggested = await runWithUsageContext(
      { projectId, jobId, userId, step: "niche", substep: "archetype" },
      () => runNicheResearch(brief)
    );
    result = {
      primary: suggested.suggestedArchetype,
      secondary: suggested.suggestedSecondary ?? undefined,
      rationale: suggested.rationale,
    };
  }
  return result;
}
