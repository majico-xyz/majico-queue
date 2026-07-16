import Redis from "ioredis";
import { bullMqConnection } from "../bull-connection";

const connection = bullMqConnection;

const LOCK_TTL_MS = 60_000;
const LOCK_RETRY_MS = 500;
const LOCK_MAX_RETRIES = 60;

/**
 * Run fn with a per-project Redis lock so only one content_templates merge runs at a time.
 * If Redis is unavailable, runs fn without the lock (best-effort).
 */
export async function withContentTemplatesMergeLock(
  projectId: string,
  fn: () => Promise<void>
): Promise<void> {
  let redis: Redis | null = null;
  try {
    redis = new Redis(connection);
  } catch (e) {
    console.warn(
      "[Worker] Redis unavailable for content_templates merge lock; merging without lock (risk of race)",
      e
    );
    await fn();
    return;
  }
  const lockKey = `lock:content_templates_merge:${projectId}`;
  const lockToken = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  let lockRenewTimer: ReturnType<typeof setInterval> | null = null;
  try {
    for (let i = 0; i < LOCK_MAX_RETRIES; i++) {
      const acquired = await redis.set(
        lockKey,
        lockToken,
        "PX",
        LOCK_TTL_MS,
        "NX"
      );
      if (acquired === "OK") break;
      if (i === LOCK_MAX_RETRIES - 1)
        throw new Error(
          `[Worker] Could not acquire content_templates merge lock for ${projectId} after ${LOCK_MAX_RETRIES} attempts`
        );
      await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
    }
    lockRenewTimer = setInterval(
      () => {
        void redis
          .eval(
            "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('PEXPIRE', KEYS[1], ARGV[2]) else return 0 end",
            1,
            lockKey,
            lockToken,
            String(LOCK_TTL_MS)
          )
          .catch(() => {});
      },
      Math.floor(LOCK_TTL_MS / 3)
    );
    await fn();
  } finally {
    if (lockRenewTimer) clearInterval(lockRenewTimer);
    await redis
      .eval(
        "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
        1,
        lockKey,
        lockToken
      )
      .catch(() => {});
    redis.quit().catch(() => {});
  }
}
