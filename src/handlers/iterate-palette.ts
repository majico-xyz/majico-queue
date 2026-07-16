import { createServiceClient } from "@/lib/supabase/server";
import { applySeedNudgeToHex, type SeedNudge } from "@/lib/palette/generate";
import { processCompileDesignSystemJob } from "@queue/handlers/compile-design-system";
import { enqueueDesignSystemChainAfterGuidelines } from "@queue/enqueue-design-system-chain";

const LOG_PREFIX = "[IteratePalette]";

type IteratePayload = {
  accentNudge?: string;
  sourceFlowId?: string | null;
};

export async function processIteratePaletteJob(
  projectId: string,
  payload?: IteratePayload
): Promise<{ ok: boolean; compileJobId: string | null }> {
  const supabase = createServiceClient();
  if (!supabase) throw new Error("Supabase service client not configured");

  const nudge = payload?.accentNudge;
  if (
    nudge === "warmer" ||
    nudge === "cooler" ||
    nudge === "lighter" ||
    nudge === "darker"
  ) {
    const seedNudge = nudge as SeedNudge;
    const { data: project } = await supabase
      .from("projects")
      .select("palette_tokens")
      .eq("id", projectId)
      .maybeSingle();
    const tokens = (
      project as {
        palette_tokens?: {
          light?: Record<string, string>;
          dark?: Record<string, string>;
        };
      } | null
    )?.palette_tokens;
    const accent = tokens?.light?.accent;
    if (accent) {
      const nextAccent = applySeedNudgeToHex(accent, seedNudge);
      const palette = tokens ?? {};
      const nextTokens = {
        light: { ...(palette.light ?? {}), accent: nextAccent },
        dark: palette.dark,
      };
      await supabase
        .from("projects")
        .update({ palette_tokens: nextTokens })
        .eq("id", projectId);
      console.log(`${LOG_PREFIX} nudge=${nudge} accent=${nextAccent}`);
    }
  }

  await processCompileDesignSystemJob(projectId);

  const chainPayload: Record<string, unknown> = {};
  if (payload?.sourceFlowId) chainPayload.sourceFlowId = payload.sourceFlowId;

  console.log(`${LOG_PREFIX} step: recompile project=${projectId}`);
  const { compileJobId } = await enqueueDesignSystemChainAfterGuidelines(
    supabase,
    projectId,
    chainPayload
  );

  return { ok: true, compileJobId };
}
