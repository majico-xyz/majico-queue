/**
 * Shared Redis connection options for BullMQ `Queue`, `Worker`, and `QueueEvents`.
 */
export declare const bullMqConnection: {
    host: string;
    port: number;
    password: string | undefined;
};
