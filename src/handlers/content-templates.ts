import { runWithUsageContext } from "@/lib/llm/usage.server";
import { withContentTemplatesMergeLock } from "./content-templates-lock";
import type { WorkerHandlerContext } from "../worker-context";
export async function processContentTemplatesJob(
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
    await supabase
      .from("projects")
      .update({
        content_templates_snapshot: {
          templates: [
            {
              id: "mock-linkedin-carousel",
              platform: "LinkedIn",
              type: "carousel",
              name: "Mock Carousel Template",
            },
          ],
          htmlTemplates: [
            {
              platform: "LinkedIn",
              type: "carousel",
              name: "Mock Carousel Template HTML",
              html: "<section><h1>{{headline}}</h1><p>{{body}}</p></section>",
            },
          ],
        } as Record<string, unknown>,
        updated_at: new Date().toISOString(),
      })
      .eq("id", projectId);
    result = { ok: true, htmlTemplatesCount: 1, mock: true };
  } else {
    const {
      generatePlatformTemplates,
      generateTemplatesForAsset,
      generateHtmlTemplateForAsset,
      PLATFORM_CONTENT_TYPES,
    } = await import("@/lib/content-templates/generate");
    const { data: project } = await supabase
      .from("projects")
      .select(
        "gtm_blueprint, content_strategy_snapshot, content_templates_snapshot"
      )
      .eq("id", projectId)
      .maybeSingle();
    const gtm = (project as { gtm_blueprint?: unknown } | null)?.gtm_blueprint;
    const strategySnapshot = (
      project as {
        content_strategy_snapshot?: unknown;
      } | null
    )?.content_strategy_snapshot;
    if (!gtm || !strategySnapshot) {
      throw new Error("Missing GTM blueprint or content strategy snapshot");
    }

    const platform = (payload as { platform?: string | null }).platform;
    const contentType = (payload as { contentType?: string | null })
      .contentType;

    // If a specific asset was requested, generate/merge just that (platform, type).
    if (platform && contentType) {
      const validTypes = (PLATFORM_CONTENT_TYPES as Record<string, string[]>)[
        platform
      ];
      if (!validTypes || !validTypes.includes(contentType)) {
        throw new Error(
          `Unsupported asset for templates: ${platform} / ${contentType}`
        );
      }

      console.log("[Worker] Starting content_templates asset", {
        jobId,
        projectId,
        platform,
        contentType,
      });

      // Generate JSON templates (existing flow)
      const templates = await runWithUsageContext(
        { projectId, jobId, userId },
        () =>
          generateTemplatesForAsset(
            gtm as any,
            strategySnapshot as any,
            platform as any,
            contentType as any
          )
      );
      if (!templates || templates.length === 0) {
        throw new Error("generateTemplatesForAsset returned no templates");
      }

      // Generate HTML template using design system few-shot examples
      const htmlTemplate = await runWithUsageContext(
        { projectId, jobId, userId },
        () =>
          generateHtmlTemplateForAsset(
            gtm as any,
            strategySnapshot as any,
            platform as any,
            contentType as any
          )
      );

      // Serialize read-merge-write per project so concurrent jobs don't overwrite each other.
      await withContentTemplatesMergeLock(projectId, async () => {
        const { data: freshProject } = await supabase
          .from("projects")
          .select("content_templates_snapshot")
          .eq("id", projectId)
          .maybeSingle();
        const existingSnapshot = (
          freshProject as {
            content_templates_snapshot?: {
              templates?: any[];
              htmlTemplates?: any[];
            } | null;
          } | null
        )?.content_templates_snapshot;
        const existingTemplates = Array.isArray(existingSnapshot?.templates)
          ? existingSnapshot!.templates
          : [];
        const existingHtmlTemplates = Array.isArray(
          existingSnapshot?.htmlTemplates
        )
          ? existingSnapshot!.htmlTemplates
          : [];

        const merged = [
          ...existingTemplates.filter(
            (t) => !t || t.platform !== platform || t.type !== contentType
          ),
          ...templates,
        ];
        const mergedHtml = [
          ...existingHtmlTemplates.filter(
            (t) => !t || t.platform !== platform || t.type !== contentType
          ),
          ...(htmlTemplate ? [htmlTemplate] : []),
        ];

        const platformsInMerged = [
          ...new Set(
            (merged as { platform?: string }[]).map((t) => t.platform)
          ),
        ].sort();
        console.log("[Worker] content_templates merge", {
          projectId,
          platform,
          contentType,
          existingCount: existingTemplates.length,
          mergedCount: merged.length,
          mergedHtmlCount: mergedHtml.length,
          platformsInMerged,
        });

        const { error: updateError } = await supabase
          .from("projects")
          .update({
            content_templates_snapshot: {
              templates: merged,
              htmlTemplates: mergedHtml,
            } as unknown as Record<string, unknown>,
            updated_at: new Date().toISOString(),
          })
          .eq("id", projectId);
        if (updateError) {
          throw new Error(
            `[Worker] content_templates snapshot update failed: ${updateError.message}`
          );
        }
      });

      console.log("[Worker] Completed content_templates asset", {
        jobId,
        projectId,
        platform,
        contentType,
        jsonCount: templates.length,
        hasHtml: !!htmlTemplate,
      });

      result = {
        ok: true,
        platform,
        contentType,
        jsonCount: templates.length,
        hasHtml: !!htmlTemplate,
      };
    } else {
      // Backwards-compatible: generate full snapshot across all platforms/types.
      const templates = await runWithUsageContext(
        { projectId, jobId, userId },
        () => generatePlatformTemplates(gtm as any, strategySnapshot as any)
      );
      if (!templates) {
        throw new Error("generatePlatformTemplates returned null");
      }
      const allPlatforms: Array<
        "LinkedIn" | "X" | "TikTok" | "Instagram" | "Facebook"
      > = ["LinkedIn", "X", "TikTok", "Instagram", "Facebook"];
      const allowed = new Set(allPlatforms);
      allowed.add("LinkedIn");
      allowed.add("X");
      (gtm as { supportingChannels?: string[] })?.supportingChannels?.forEach(
        (ch) => {
          if (allPlatforms.includes(ch as (typeof allPlatforms)[number])) {
            allowed.add(ch as (typeof allPlatforms)[number]);
          }
        }
      );
      const htmlTemplates: Array<{
        platform: string;
        type: string;
        name: string;
        html: string;
      }> = [];
      for (const platform of allPlatforms) {
        if (!allowed.has(platform)) continue;
        const types = PLATFORM_CONTENT_TYPES[platform] ?? [];
        for (const contentType of types) {
          try {
            const htmlTemplate = await runWithUsageContext(
              { projectId, jobId, userId },
              () =>
                generateHtmlTemplateForAsset(
                  gtm as any,
                  strategySnapshot as any,
                  platform as any,
                  contentType as any
                )
            );
            if (htmlTemplate) htmlTemplates.push(htmlTemplate);
          } catch {
            // continue with other platform/type
          }
        }
      }
      const snapshot = { templates, htmlTemplates };
      await supabase
        .from("projects")
        .update({
          content_templates_snapshot: snapshot as unknown as Record<
            string,
            unknown
          >,
          updated_at: new Date().toISOString(),
        })
        .eq("id", projectId);
      result = { ok: true, htmlTemplatesCount: htmlTemplates.length };
    }
  }
  return result;
}
