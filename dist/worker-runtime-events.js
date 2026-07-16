/**
 * Persist job lifecycle analytics rows for all flow steps.
 */
export async function persistJobRuntimeEvent(args) {
    if (!args.jobId || !args.projectId || !args.jobType)
        return;
    const { createServiceClient } = await import("@/lib/supabase/service-only");
    const supabase = createServiceClient();
    if (!supabase)
        return;
    const { data: projectRow } = await supabase
        .from("projects")
        .select("user_id")
        .eq("id", args.projectId)
        .maybeSingle();
    const userId = projectRow?.user_id ?? null;
    await supabase.from("job_runtime_events").insert({
        user_id: userId,
        project_id: args.projectId,
        job_id: args.jobId,
        job_type: args.jobType,
        event_name: args.eventName,
        status: args.status,
        error: args.error ?? null,
        metadata: args.metadata ?? {},
    });
}
