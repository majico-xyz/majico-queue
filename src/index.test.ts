import { describe, expect, it } from "vitest";
import { majicoQueueName, type MajicoJobData } from "./index";

describe("@queue package smoke", () => {
  it("re-exports queue client symbols", () => {
    expect(majicoQueueName).toBe("majico-jobs");
    const sample: MajicoJobData = {
      jobId: "job-1",
      type: "niche_research",
      projectId: "p1",
    };
    expect(sample.type).toBe("niche_research");
  });
});
