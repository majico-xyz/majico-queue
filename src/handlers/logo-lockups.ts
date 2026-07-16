import { buildLogoLockups } from "@/lib/logo/build-lockups";
import type { WorkerHandlerContext } from "../worker-context";

/**
 * Handles `logo_lockups` worker jobs — builds SVG lockup grid after logo selection.
 */
export async function processLogoLockupsJob(
  ctx: WorkerHandlerContext
): Promise<Record<string, unknown>> {
  const { supabase, projectId, payload } = ctx;
  const sourceFlowId =
    typeof payload?.sourceFlowId === "string"
      ? payload.sourceFlowId.trim()
      : "";

  const { data: project } = await (supabase as any)
    .from("projects")
    .select(
      "name, logo_svg, logo_svg_by_flow, heading_font, palette_tokens, selected_logo_template_id"
    )
    .eq("id", projectId)
    .maybeSingle();

  if (!project) {
    throw new Error("Project not found for logo_lockups");
  }

  const logoByFlow = (project as { logo_svg_by_flow?: Record<string, string> })
    .logo_svg_by_flow;
  const logoSvg =
    (sourceFlowId && logoByFlow?.[sourceFlowId]?.trim()) ||
    (project as { logo_svg?: string }).logo_svg?.trim() ||
    "";

  if (!logoSvg) {
    return { ok: false, reason: "missing_logo_svg", sourceFlowId };
  }

  const { data: briefs } = await (supabase as any)
    .from("briefs")
    .select("product_name")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false })
    .limit(1);

  const productName =
    (
      briefs?.[0] as { product_name?: string } | undefined
    )?.product_name?.trim() ||
    (project as { name?: string | null }).name?.trim() ||
    "Brand";

  const palette = (project as { palette_tokens?: { accent?: string } })
    .palette_tokens;
  const accentHex =
    typeof palette?.accent === "string" && palette.accent.trim()
      ? palette.accent.trim()
      : "#6366F1";

  const slug =
    productName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "brand";

  const { lockups } = buildLogoLockups({
    markSvg: logoSvg,
    productName,
    slug,
    accentHex,
    headingFont:
      (project as { heading_font?: string | null }).heading_font?.trim() ||
      "Inter",
  });

  return {
    ok: true,
    sourceFlowId: sourceFlowId || null,
    lockupCount: lockups.length,
  };
}
