import { getBrandContextWithService } from "@/lib/content-assets/brand-context";
import {
  resolveImageGenProvider,
  type ImageGenAsset,
} from "@/lib/image-gen/provider";
import { persistCreativeAssetToStorage } from "@/lib/image-gen/storage";
import { upsertProjectAssetIfAvailable } from "@/lib/project-assets/store";
import { createServiceClient } from "@/lib/supabase/server";
import {
  resolveVideoGenProvider,
  type VideoGenAsset,
} from "@/lib/video-gen/provider";

const LOG_PREFIX = "[CreativeBatch]";

type CreativeSlot = {
  slotId: string;
  prompt?: string;
  mediaType?: "image" | "video";
};

type CreativeBatchPayload = {
  slots?: CreativeSlot[];
  sourceJobId?: string;
};

function isPremiumSlot(slotId: string): boolean {
  return slotId === "hero" || slotId.startsWith("hero-");
}

async function persistSlotAsset(
  supabase: NonNullable<ReturnType<typeof createServiceClient>>,
  projectId: string,
  asset: ImageGenAsset | VideoGenAsset,
  prompt: string,
  jobId?: string,
  payload?: CreativeBatchPayload
): Promise<{ slotId: string; url: string }> {
  const storedUrl = await persistCreativeAssetToStorage(
    supabase,
    projectId,
    asset
  );
  await upsertProjectAssetIfAvailable(supabase, {
    projectId,
    slotId: asset.slotId,
    url: storedUrl,
    provider: asset.provider,
    prompt,
    sourceJobId: jobId ?? payload?.sourceJobId ?? null,
  });
  return { slotId: asset.slotId, url: storedUrl };
}

export async function processCreativeBatchJob(
  projectId: string,
  payload?: CreativeBatchPayload,
  jobId?: string
): Promise<{ ok: boolean; assets: Array<{ slotId: string; url: string }> }> {
  const supabase = createServiceClient();
  if (!supabase) throw new Error("Supabase service client not configured");

  const brand = await getBrandContextWithService(projectId);
  const productName = brand?.productName ?? "Brand";
  const slots: CreativeSlot[] =
    payload?.slots && payload.slots.length > 0
      ? payload.slots
      : [{ slotId: "hero", prompt: `${productName} brand hero image` }];

  const assets: Array<{ slotId: string; url: string }> = [];

  for (const slot of slots) {
    const prompt =
      slot.prompt ?? `${productName} social visual, on-brand, minimal`;
    const premium = isPremiumSlot(slot.slotId);
    const aspectRatio = slot.slotId === "hero" ? "16:9" : "1:1";

    if (slot.mediaType === "video") {
      const videoProvider = resolveVideoGenProvider({ premium });
      const generated = await videoProvider.generate({
        prompt,
        slotId: slot.slotId,
        aspectRatio,
        premium,
        sourceImageUrl: brand?.heroImageUrl ?? undefined,
      });
      assets.push(
        await persistSlotAsset(
          supabase,
          projectId,
          generated,
          prompt,
          jobId,
          payload
        )
      );
      console.log(
        `${LOG_PREFIX} slot=${slot.slotId} provider=${generated.provider} media=video`
      );
      continue;
    }

    const imageProvider = resolveImageGenProvider({ premium });
    const generated = await imageProvider.generate({
      prompt,
      slotId: slot.slotId,
      aspectRatio,
      premium,
    });
    assets.push(
      await persistSlotAsset(
        supabase,
        projectId,
        generated,
        prompt,
        jobId,
        payload
      )
    );
    console.log(
      `${LOG_PREFIX} slot=${slot.slotId} provider=${generated.provider} media=image`
    );
  }

  return { ok: true, assets };
}
