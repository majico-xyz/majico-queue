import { beforeEach, describe, expect, it, vi } from "vitest";

const mockQueueCtor = vi.fn();

vi.mock("bullmq", () => ({
  Queue: function MockQueue(...args: unknown[]) {
    return mockQueueCtor(...args);
  },
}));

describe("cancelEnqueuedJob", () => {
  beforeEach(() => {
    mockQueueCtor.mockReset();
    vi.resetModules();
  });

  it("removes a waiting queued job", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const getState = vi.fn().mockResolvedValue("waiting");
    const getJob = vi.fn().mockResolvedValue({
      getState,
      remove,
    });
    mockQueueCtor.mockReturnValue({ getJob });

    const { cancelEnqueuedJob } = await import("./client");
    const result = await cancelEnqueuedJob("job-1");

    expect(result).toEqual({ removed: true, state: "waiting" });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("does not remove a processing job", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    const getState = vi.fn().mockResolvedValue("active");
    const getJob = vi.fn().mockResolvedValue({
      getState,
      remove,
    });
    mockQueueCtor.mockReturnValue({ getJob });

    const { cancelEnqueuedJob } = await import("./client");
    const result = await cancelEnqueuedJob("job-2");

    expect(result).toEqual({ removed: false, state: "active" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("returns null state when job is missing", async () => {
    const getJob = vi.fn().mockResolvedValue(null);
    mockQueueCtor.mockReturnValue({ getJob });

    const { cancelEnqueuedJob } = await import("./client");
    const result = await cancelEnqueuedJob("missing-job");

    expect(result).toEqual({ removed: false, state: null });
  });
});
