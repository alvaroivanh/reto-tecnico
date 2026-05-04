'use strict';

const env = process.env;

const config = {
    nodeEnv: env.NODE_ENV || 'development',
    port: parseInt(env.PORT || '3000', 10),
    logLevel: env.LOG_LEVEL || 'info',

    db: {
        url: env.DATABASE_URL || 'postgres://ccs:ccs_password@localhost:5432/ccs',
        poolMax: parseInt(env.DB_POOL_MAX || '20', 10),
        idleTimeoutMs: parseInt(env.DB_IDLE_TIMEOUT_MS || '30000', 10),
    },

    redis: {
        url: env.REDIS_URL || 'redis://localhost:6379',
    },

    streams: {
        signals: env.SIGNALS_STREAM || 'signals:incoming',
        dlq: env.DLQ_STREAM || 'signals:dlq',
        consumerGroup: env.WORKER_CONSUMER_GROUP || 'ccs-workers',
        consumerId: env.WORKER_CONSUMER_ID || `worker-${process.pid}`,
        blockMs: parseInt(env.WORKER_BLOCK_MS || '1000', 10),
        batchSize: parseInt(env.WORKER_BATCH_SIZE || '32', 10),
        concurrency: parseInt(env.WORKER_CONCURRENCY || '16', 10),
        maxRetries: parseInt(env.WORKER_MAX_RETRIES || '3', 10),
    },

    cache: {
        rulesTtlSeconds: parseInt(env.RULES_CACHE_TTL || '60', 10),
    },

    simulate: {
        targetUrl: env.SIMULATE_TARGET_URL || 'http://localhost:3000',
        rps: parseInt(env.SIMULATE_RPS || '500', 10),
        durationSeconds: parseInt(env.SIMULATE_DURATION_SECONDS || '120', 10),
        panicProbability: parseFloat(env.SIMULATE_PANIC_PROB || '0.01'),
    },
};

module.exports = config;
