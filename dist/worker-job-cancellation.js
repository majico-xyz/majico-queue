export const CANCELLED_BY_USER_MARKER = "[cancelled_by_user]";
export async function isJobCancelled(supabase, dbJobId) {
    const { data } = await supabase
        .from("jobs")
        .select("status, error")
        .eq("id", dbJobId)
        .maybeSingle();
    if (!data)
        return false;
    const status = data.status ?? null;
    const error = data.error ?? "";
    const cancelledWithNewStatus = status === "cancelled";
    const cancelledWithLegacyFailedMarker = status === "failed" &&
        typeof error === "string" &&
        error.includes(CANCELLED_BY_USER_MARKER);
    return cancelledWithNewStatus || cancelledWithLegacyFailedMarker;
}
export async function assertJobNotCancelled(supabase, dbJobId, context) {
    const cancelled = await isJobCancelled(supabase, dbJobId);
    if (cancelled) {
        throw new Error(`${CANCELLED_BY_USER_MARKER} ${context}`);
    }
}
