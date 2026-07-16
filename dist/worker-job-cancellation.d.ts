export declare const CANCELLED_BY_USER_MARKER = "[cancelled_by_user]";
type JobsSelectClient = {
    from: (table: string) => {
        select: (query: string) => {
            eq: (column: string, value: string) => {
                maybeSingle: () => Promise<{
                    data: {
                        status?: string | null;
                        error?: string | null;
                    } | null;
                }>;
            };
        };
    };
};
export declare function isJobCancelled(supabase: JobsSelectClient, dbJobId: string): Promise<boolean>;
export declare function assertJobNotCancelled(supabase: JobsSelectClient, dbJobId: string, context: string): Promise<void>;
export {};
