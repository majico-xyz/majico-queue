import { createServiceClient } from "@/lib/supabase/server";
import { buildDesignTokensFromProject, renderDesignTokensCss, } from "@/lib/design-tokens/build";
const LOG_PREFIX = "[CompileDesignSystem]";
export async function processCompileDesignSystemJob(projectId) {
    const supabase = createServiceClient();
    if (!supabase) {
        throw new Error("Supabase service client not configured");
    }
    const { data: project, error } = await supabase
        .from("projects")
        .select("primary_archetype, heading_font, body_font, palette_tokens, design_tokens_json")
        .eq("id", projectId)
        .maybeSingle();
    if (error)
        throw error;
    if (!project)
        throw new Error("Project not found for compile_design_system");
    const row = project;
    const tokens = buildDesignTokensFromProject(row);
    const tokensCss = renderDesignTokensCss(tokens);
    const { error: updateError } = await supabase
        .from("projects")
        .update({ design_tokens_json: tokens })
        .eq("id", projectId);
    if (updateError)
        throw updateError;
    console.log(`${LOG_PREFIX} step: persist_tokens project=${projectId} cssBytes=${tokensCss.length}`);
    return {
        designTokensJson: tokens,
        tokensCssLength: tokensCss.length,
    };
}
