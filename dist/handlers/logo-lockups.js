import { buildLogoLockups } from "@/lib/logo/build-lockups";
/**
 * Handles `logo_lockups` worker jobs — builds SVG lockup grid after logo selection.
 */
export async function processLogoLockupsJob(ctx) {
    const { supabase, projectId, payload } = ctx;
    const sourceFlowId = typeof payload?.sourceFlowId === "string"
        ? payload.sourceFlowId.trim()
        : "";
    const { data: project } = await supabase
        .from("projects")
        .select("name, logo_svg, logo_svg_by_flow, heading_font, palette_tokens, selected_logo_template_id")
        .eq("id", projectId)
        .maybeSingle();
    if (!project) {
        throw new Error("Project not found for logo_lockups");
    }
    const logoByFlow = project
        .logo_svg_by_flow;
    const logoSvg = (sourceFlowId && logoByFlow?.[sourceFlowId]?.trim()) ||
        project.logo_svg?.trim() ||
        "";
    if (!logoSvg) {
        return { ok: false, reason: "missing_logo_svg", sourceFlowId };
    }
    const { data: briefs } = await supabase
        .from("briefs")
        .select("product_name")
        .eq("project_id", projectId)
        .order("created_at", { ascending: false })
        .limit(1);
    const productName = briefs?.[0]?.product_name?.trim() ||
        project.name?.trim() ||
        "Brand";
    const palette = project
        .palette_tokens;
    const accentHex = typeof palette?.accent === "string" && palette.accent.trim()
        ? palette.accent.trim()
        : "#6366F1";
    const slug = productName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "brand";
    const { lockups } = buildLogoLockups({
        markSvg: logoSvg,
        productName,
        slug,
        accentHex,
        headingFont: project.heading_font?.trim() ||
            "Inter",
    });
    return {
        ok: true,
        sourceFlowId: sourceFlowId || null,
        lockupCount: lockups.length,
    };
}
