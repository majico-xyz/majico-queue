import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetQueue = vi.fn();
const mockEnqueueJob = vi.fn();
const mockCreateServiceClient = vi.fn();
const mockRedisDel = vi.fn();
const mockRedisLrem = vi.fn();
const mockRedisQuit = vi.fn();

vi.mock("./client", () => ({
  getQueue: () => mockGetQueue(),
  enqueueJob: (...args: unknown[]) => mockEnqueueJob(...args),
  majicoQueueName: "majico-jobs",
}));

vi.mock("ioredis", () => ({
  default: class MockRedis {
    del = mockRedisDel;
    lrem = mockRedisLrem;
    quit = mockRedisQuit;
  },
}));

vi.mock("@/lib/supabase/service-only", () => ({
  createServiceClient: () => mockCreateServiceClient(),
}));

describe("releaseStaleActiveBullJob", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisDel.mockResolvedValue(1);
    mockRedisLrem.mockResolvedValue(1);
    mockRedisQuit.mockResolvedValue("OK");
    mockEnqueueJob.mockResolvedValue("bull-1");
  });

  it("releases an active lock and re-enqueues the DB row", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    mockGetQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        getState: vi.fn().mockResolvedValue("active"),
        remove,
      }),
    });
    mockCreateServiceClient.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                project_id: "project-1",
                type: "guidelines",
                payload: { sourceFlowId: "flow-1" },
                status: "processing",
              },
            }),
          }),
        }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ error: null }),
          }),
        }),
      }),
    });

    const { releaseStaleActiveBullJob } =
      await import("./release-stale-active-bull-job");
    const result = await releaseStaleActiveBullJob({ jobId: "job-active" });

    expect(result).toEqual({
      jobId: "job-active",
      released: true,
      reenqueued: true,
      previousState: "active",
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mockEnqueueJob).toHaveBeenCalledWith({
      jobId: "job-active",
      projectId: "project-1",
      type: "guidelines",
      payload: { sourceFlowId: "flow-1" },
    });
  });

  it("skips non-active Bull jobs", async () => {
    mockGetQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        getState: vi.fn().mockResolvedValue("waiting"),
      }),
    });

    const { releaseStaleActiveBullJob } =
      await import("./release-stale-active-bull-job");
    const result = await releaseStaleActiveBullJob({ jobId: "job-waiting" });

    expect(result.released).toBe(false);
    expect(result.reason).toBe("not_active");
  });
});

describe("parseLockRenewalFailedJobId", () => {
  it("extracts the job id from BullMQ lock renewal errors", async () => {
    const { parseLockRenewalFailedJobId } =
      await import("./release-stale-active-bull-job");
    expect(
      parseLockRenewalFailedJobId(
        new Error(
          "could not renew lock for job 323678c3-4f5f-4806-8d00-67daa2090947"
        )
      )
    ).toBe("323678c3-4f5f-4806-8d00-67daa2090947");
  });
});
