import type { MockBuildContext } from "@/lib/ai/mock-engine/builders";
/** Minimal Supabase client surface used by worker job handlers. */
export type WorkerSupabaseClient = {
    from: (table: string) => {
        select: (query: string) => unknown;
        update: (values: Record<string, unknown>) => {
            eq: (column: string, value: string) => Promise<{
                error?: {
                    message: string;
                } | null;
            }>;
        };
        insert: (values: Record<string, unknown>) => Promise<{
            error?: {
                message: string;
            } | null;
        }>;
        eq: (column: string, value: string) => unknown;
        order: (column: string, options: {
            ascending: boolean;
        }) => unknown;
        limit: (n: number) => unknown;
        single: () => Promise<{
            data: unknown;
            error?: {
                message: string;
            } | null;
        }>;
        maybeSingle: () => Promise<{
            data: unknown;
            error?: {
                message: string;
            } | null;
        }>;
    };
};
export type WorkerHandlerContext = {
    supabase: WorkerSupabaseClient;
    jobId: string;
    projectId: string;
    dbJobId: string;
    userId: string | undefined;
    type: string;
    payload: Record<string, unknown> | undefined;
    mockMode: boolean;
    mockContext: MockBuildContext;
};
