/**
 * Shared Redis connection options for BullMQ `Queue`, `Worker`, and `QueueEvents`.
 */
export const bullMqConnection = {
    host: process.env.REDIS_HOST ?? "localhost",
    port: parseInt(process.env.REDIS_PORT ?? "6379", 10),
    password: process.env.REDIS_PASSWORD ?? undefined,
};
