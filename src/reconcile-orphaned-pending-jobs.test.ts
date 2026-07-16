import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetQueue = vi.fn();
const mockEnqueueJob = vi.fn();
const mockCreateServiceClient = vi.fn();

vi.mock("./client", () => ({
  getQueue: () => mockGetQueue(),
  enqueueJob: (...args: unknown[]) => mockEnqueueJob(...args),
}));

vi.mock("@/lib/supabase/service-only", () => ({
  createServiceClient: () => mockCreateServiceClient(),
}));

function buildSupabase(rows: Array<Record<string, unknown>>) {
  const limit = vi.fn().mockResolvedValue({ data: rows, error: null });
  const order = vi.fn().mockReturnValue({ limit });
  const select = vi
    .fn()
    .mockReturnValue({ order, in: vi.fn().mockReturnValue({ order }) });
  const chain = {
    select,
    in: vi.fn().mockReturnValue({ order }),
    order,
    limit,
  };
  select.mockReturnValue(chain);
  chain.in = vi.fn().mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.limit.mockResolvedValue({ data: rows, error: null });

  return {
    from: vi.fn().mockReturnValue(chain),
  };
}

describe("reconcileOrphanedPendingJobs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("re-enqueues pending rows missing from BullMQ with stored payload", async () => {
    mockGetQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue(null),
    });
    mockEnqueueJob.mockResolvedValue("bull-1");
    mockCreateServiceClient.mockReturnValue(
      buildSupabase([
        {
          id: "job-orphan",
          project_id: "project-1",
          type: "guidelines",
          payload: { source: "studio-agent", sourceFlowId: "flow-1" },
        },
      ])
    );

    const { reconcileOrphanedPendingJobs } =
      await import("./reconcile-orphaned-pending-jobs");
    const result = await reconcileOrphanedPendingJobs();

    expect(result).toEqual({ scanned: 1, reenqueued: 1 });
    expect(mockEnqueueJob).toHaveBeenCalledWith({
      jobId: "job-orphan",
      projectId: "project-1",
      type: "guidelines",
      payload: { source: "studio-agent", sourceFlowId: "flow-1" },
    });
  });

  it("skips pending rows that still have a waiting BullMQ job", async () => {
    mockGetQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        getState: vi.fn().mockResolvedValue("waiting"),
      }),
    });
    mockCreateServiceClient.mockReturnValue(
      buildSupabase([
        {
          id: "job-live",
          project_id: "project-1",
          type: "guidelines",
          payload: null,
        },
      ])
    );

    const { reconcileOrphanedPendingJobs } =
      await import("./reconcile-orphaned-pending-jobs");
    const result = await reconcileOrphanedPendingJobs();

    expect(result).toEqual({ scanned: 1, reenqueued: 0 });
    expect(mockEnqueueJob).not.toHaveBeenCalled();
  });

  it("re-enqueues when BullMQ job is in a terminal state", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    mockGetQueue.mockReturnValue({
      getJob: vi.fn().mockResolvedValue({
        getState: vi.fn().mockResolvedValue("failed"),
        remove,
      }),
    });
    mockEnqueueJob.mockResolvedValue("bull-2");
    mockCreateServiceClient.mockReturnValue(
      buildSupabase([
        {
          id: "job-terminal",
          project_id: "project-2",
          type: "compile_design_system",
          payload: null,
        },
      ])
    );

    const { reconcileOrphanedPendingJobs } =
      await import("./reconcile-orphaned-pending-jobs");
    const result = await reconcileOrphanedPendingJobs();

    expect(result).toEqual({ scanned: 1, reenqueued: 1 });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(mockEnqueueJob).toHaveBeenCalledWith({
      jobId: "job-terminal",
      projectId: "project-2",
      type: "compile_design_system",
      payload: undefined,
    });
  });
});

describe("shouldReenqueueOrphanedBullJob", () => {
  it("re-enqueues when bull job is missing", async () => {
    const { shouldReenqueueOrphanedBullJob } =
      await import("./reconcile-orphaned-pending-jobs");
    expect(shouldReenqueueOrphanedBullJob(null)).toBe(true);
    expect(shouldReenqueueOrphanedBullJob(undefined)).toBe(true);
  });

  it("skips active bull states", async () => {
    const { shouldReenqueueOrphanedBullJob } =
      await import("./reconcile-orphaned-pending-jobs");
    expect(shouldReenqueueOrphanedBullJob("waiting")).toBe(false);
    expect(shouldReenqueueOrphanedBullJob("delayed")).toBe(false);
    expect(shouldReenqueueOrphanedBullJob("active")).toBe(false);
  });

  it("re-enqueues terminal bull states", async () => {
    const { shouldReenqueueOrphanedBullJob } =
      await import("./reconcile-orphaned-pending-jobs");
    expect(shouldReenqueueOrphanedBullJob("completed")).toBe(true);
    expect(shouldReenqueueOrphanedBullJob("failed")).toBe(true);
  });
});
