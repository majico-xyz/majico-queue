import { getBrandContextWithService } from "@/lib/content-assets/brand-context";
import { resolveImageGenProvider } from "@/lib/image-gen/provider";
import { persistCreativeAssetToStorage } from "@/lib/image-gen/storage";
import {
  getProjectAssetUrl,
  upsertProjectAssetIfAvailable,
} from "@/lib/project-assets/store";
import { createServiceClient } from "@/lib/supabase/server";

const LOG_PREFIX = "[CreativeRefine]";

type CreativeRefinePayload = {
  slotId?: string;
  prompt?: string;
  refinePrompt?: string;
};

export async function processCreativeRefineJob(
  projectId: string,
  payload?: CreativeRefinePayload,
  jobId?: string
): Promise<{ ok: boolean; asset: { slotId: string; url: string } | null }> {
  const supabase = createServiceClient();
  if (!supabase) throw new Error("Supabase service client not configured");

  const slotId = payload?.slotId?.trim() || "hero";
  const refineText =
    payload?.refinePrompt?.trim() ||
    payload?.prompt?.trim() ||
    "Refine for clearer brand alignment, minimal composition";

  const sourceUrl = await getProjectAssetUrl(supabase, projectId, slotId);
  const brand = await getBrandContextWithService(projectId);
  const productName = brand?.productName ?? "Brand";
  const prompt = `${productName}: ${refineText}`;
  const premium = slotId === "hero" || slotId.startsWith("hero-");

  const provider = resolveImageGenProvider({ premium });
  const generated = await provider.generate({
    prompt,
    slotId,
    aspectRatio: slotId === "hero" ? "16:9" : "1:1",
    sourceUrl: sourceUrl ?? undefined,
    premium,
  });

  const storedUrl = await persistCreativeAssetToStorage(
    supabase,
    projectId,
    generated
  );
  await upsertProjectAssetIfAvailable(supabase, {
    projectId,
    slotId,
    url: storedUrl,
    provider: generated.provider,
    prompt,
    sourceJobId: jobId ?? null,
  });

  console.log(`${LOG_PREFIX} slot=${slotId} provider=${generated.provider}`);

  return {
    ok: true,
    asset: { slotId, url: storedUrl },
  };
}
