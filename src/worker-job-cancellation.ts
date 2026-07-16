export const CANCELLED_BY_USER_MARKER = "[cancelled_by_user]";

type JobsSelectClient = {
  from: (table: string) => {
    select: (query: string) => {
      eq: (
        column: string,
        value: string
      ) => {
        maybeSingle: () => Promise<{
          data: { status?: string | null; error?: string | null } | null;
        }>;
      };
    };
  };
};

export async function isJobCancelled(
  supabase: JobsSelectClient,
  dbJobId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("jobs")
    .select("status, error")
    .eq("id", dbJobId)
    .maybeSingle();
  if (!data) return false;
  const status = (data as { status?: string | null }).status ?? null;
  const error = (data as { error?: string | null }).error ?? "";
  const cancelledWithNewStatus = status === "cancelled";
  const cancelledWithLegacyFailedMarker =
    status === "failed" &&
    typeof error === "string" &&
    error.includes(CANCELLED_BY_USER_MARKER);
  return cancelledWithNewStatus || cancelledWithLegacyFailedMarker;
}

export async function assertJobNotCancelled(
  supabase: JobsSelectClient,
  dbJobId: string,
  context: string
): Promise<void> {
  const cancelled = await isJobCancelled(supabase, dbJobId);
  if (cancelled) {
    throw new Error(`${CANCELLED_BY_USER_MARKER} ${context}`);
  }
}
