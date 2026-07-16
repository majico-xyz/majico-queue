import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/llm/usage.server", () => ({
  runWithUsageContext: async (_ctx: unknown, fn: () => Promise<unknown>) =>
    fn(),
}));

const mockFieldSuggest = vi.fn();
const mockBatchSuggest = vi.fn();
const mockDensityScan = vi.fn();

vi.mock("@/lib/llm/studio-rail-field-suggest", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/llm/studio-rail-field-suggest")
  >("@/lib/llm/studio-rail-field-suggest");
  return {
    ...actual,
    generateStudioRailFieldSuggestion: (
      ...args: Parameters<typeof actual.generateStudioRailFieldSuggestion>
    ) => mockFieldSuggest(...args),
  };
});

vi.mock("@/lib/llm/studio-rail-brief-batch-suggest", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/llm/studio-rail-brief-batch-suggest")
  >("@/lib/llm/studio-rail-brief-batch-suggest");
  return {
    ...actual,
    generateStudioRailBriefBatchSuggestions: (
      ...args: Parameters<typeof actual.generateStudioRailBriefBatchSuggestions>
    ) => mockBatchSuggest(...args),
  };
});

vi.mock("@/lib/market/run-competitive-density-scan", () => ({
  runCompetitiveDensityScan: (...args: unknown[]) => mockDensityScan(...args),
}));

describe("processStudioRailSyncJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 suggestion for studio_rail_suggest_field", async () => {
    mockFieldSuggest.mockResolvedValueOnce("One good line.");
    const { processStudioRailSyncJob } =
      await import("@queue/process-studio-rail-sync-job");
    const out = await processStudioRailSyncJob({
      jobId: "job-1",
      projectId: "proj-1",
      type: "studio_rail_suggest_field",
      payload: {
        userId: "user-1",
        fieldId: "idea-pitch",
        values: {},
        alreadyTried: [],
        briefSnapshot: {},
      },
    });
    expect(out.studioRailResponse.status).toBe(200);
    expect(out.studioRailResponse.body).toEqual({
      suggestion: "One good line.",
    });
  });

  it("returns 503 when batch generator returns null", async () => {
    mockBatchSuggest.mockResolvedValueOnce(null);
    const { processStudioRailSyncJob } =
      await import("@queue/process-studio-rail-sync-job");
    const out = await processStudioRailSyncJob({
      jobId: "job-1",
      projectId: "proj-1",
      type: "studio_rail_suggest_brief_batch",
      payload: {
        userId: "user-1",
        values: {},
        alreadyTriedByField: {},
      },
    });
    expect(out.studioRailResponse.status).toBe(503);
    expect(out.studioRailResponse.body.error).toMatch(/unavailable/i);
  });

  it("runs competitive scan for studio_rail_score_brief_market", async () => {
    mockDensityScan.mockResolvedValueOnce({ skipped: true, reason: "x" });
    const { processStudioRailSyncJob } =
      await import("@queue/process-studio-rail-sync-job");
    const out = await processStudioRailSyncJob({
      jobId: "job-1",
      projectId: "proj-1",
      type: "studio_rail_score_brief_market",
      payload: {
        userId: "user-1",
        mergedBrief: {
          product_name: "Acme",
          one_liner: "Does things",
          audience: null,
          niche_keywords: ["widgets"],
        },
      },
    });
    expect(mockDensityScan).toHaveBeenCalledTimes(1);
    expect(out.studioRailResponse.status).toBe(200);
    expect(out.studioRailResponse.body.result).toEqual({
      skipped: true,
      reason: "x",
    });
  });
});
