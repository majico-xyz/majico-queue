import { describe, expect, it, vi } from "vitest";
import type { WorkerHandlerContext } from "@queue/worker-context";

vi.mock("../worker-job-cancellation", () => ({
  assertJobNotCancelled: vi.fn(async () => undefined),
}));

vi.mock("@/lib/llm/usage.server", () => ({
  runWithUsageContext: async (_ctx: unknown, fn: () => Promise<unknown>) =>
    fn(),
}));

function createSupabaseWithProject(project: Record<string, unknown> | null) {
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        update: () => ({
          eq: async () => ({ error: null }),
        }),
        insert: async () => ({ error: null }),
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        single: async () => ({ data: null, error: null }),
        maybeSingle: async () => ({
          data:
            table === "projects"
              ? project
              : table === "briefs"
                ? [{ product_name: "Acme" }]
                : null,
        }),
      };
      return chain;
    },
  };
}

describe("processContentPlanJob", () => {
  it("throws a clear error when contentPillars is missing from strategy snapshot", async () => {
    const { processContentPlanJob } = await import("./content-plan");
    const supabase = createSupabaseWithProject({
      gtm_blueprint: {
        targetMarket: "B2B founders",
        positioning: "Ship faster",
        primaryChannel: "LinkedIn",
      },
      content_strategy_snapshot: {
        topicResearchSummary: "Partial snapshot from topic research only",
        topicResearchTopics: ["founder tips"],
      },
    });

    await expect(
      processContentPlanJob({
        supabase: supabase as WorkerHandlerContext["supabase"],
        jobId: "job-1",
        projectId: "proj-1",
        dbJobId: "job-1",
        userId: "user-1",
        type: "content_plan",
        payload: undefined,
        mockMode: false,
        mockContext: {
          projectId: "proj-1",
          jobId: "job-1",
          type: "content_plan",
          seed: "test",
        },
      })
    ).rejects.toThrow(
      "content_strategy_snapshot missing contentPillars — run content_strategy before content_plan"
    );
  }, 30_000);
});
