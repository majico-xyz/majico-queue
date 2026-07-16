import type { SupabaseClient } from "@supabase/supabase-js";
/** After guidelines: compile tokens (DESIGN.md follows compile completion). */
export declare function enqueueDesignSystemChainAfterGuidelines(supabase: SupabaseClient, projectId: string, payload?: Record<string, unknown>): Promise<{
    compileJobId: string | null;
    designMdJobId: string | null;
}>;
/** After compile_design_system: enqueue DESIGN.md when a studio flow id is present. */
export declare function enqueueStudioDesignMdAfterCompile(supabase: SupabaseClient, projectId: string, payload?: Record<string, unknown>): Promise<string | null>;
/** After studio_design_md: enqueue BRAND.md when a studio flow id is present. */
export declare function enqueueStudioBrandMdAfterDesignMd(supabase: SupabaseClient, projectId: string, payload?: Record<string, unknown>): Promise<string | null>;
