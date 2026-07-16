export function parseTimeoutWithFloor(
  rawValue: string | undefined,
  fallbackMs: number,
  minMs: number
): number {
  const parsed = parseInt(rawValue ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallbackMs;
  return Math.max(parsed, minMs);
}

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export const CONTENT_PLAN_TIMEOUT_MS = parseTimeoutWithFloor(
  process.env.CONTENT_PLAN_JOB_TIMEOUT_MS,
  FIFTEEN_MINUTES_MS,
  FIFTEEN_MINUTES_MS
);

export const CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS = parseTimeoutWithFloor(
  process.env.CONTENT_PLAN_ENSURE_TEMPLATES_TIMEOUT_MS,
  FIFTEEN_MINUTES_MS,
  FIFTEEN_MINUTES_MS
);

export async function withTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
): Promise<T> {
  return await Promise.race([
    task,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs)
    ),
  ]);
}
