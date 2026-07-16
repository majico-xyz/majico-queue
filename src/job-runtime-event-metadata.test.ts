import { describe, expect, it } from "vitest";
import { buildJobRuntimeEventMetadata } from "./job-runtime-event-metadata";

describe("buildJobRuntimeEventMetadata", () => {
  it("captures sourceFlowId when present", () => {
    const metadata = buildJobRuntimeEventMetadata({
      bullJobId: "bull-1",
      attemptsMade: 0,
      payload: {
        sourceFlowId: "flow-a",
      },
    });
    expect(metadata.sourceFlowId).toBe("flow-a");
    expect(metadata.flowId).toBeNull();
    expect(metadata.flowContextKey).toBe("flow-a");
  });

  it("captures flowId for logo jobs and differentiates distinct flows", () => {
    const flowA = buildJobRuntimeEventMetadata({
      bullJobId: "bull-2",
      attemptsMade: 1,
      payload: { flowId: "flow-a" },
    });
    const flowB = buildJobRuntimeEventMetadata({
      bullJobId: "bull-3",
      attemptsMade: 1,
      payload: { flowId: "flow-b" },
    });
    expect(flowA.flowId).toBe("flow-a");
    expect(flowB.flowId).toBe("flow-b");
    expect(flowA.flowContextKey).not.toBe(flowB.flowContextKey);
  });
});
