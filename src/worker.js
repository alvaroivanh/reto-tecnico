'use strict';

const config = require('./config');
const logger = require('./lib/logger');
const dbPool = require('./db/pool');
const redisClient = require('./redis/client');
const { processSignal } = require('./services/processor');

const STREAM = config.streams.signals;
const DLQ    = config.streams.dlq;
const GROUP  = config.streams.consumerGroup;
const CONSUMER = config.streams.consumerId;

let running = true;

async function processEntry(entryId, fields) {
    let payload;
    try {
        const idx = fields.indexOf('data');
        const json = idx >= 0 ? fields[idx + 1] : null;
        payload = JSON.parse(json);
    } catch (err) {
        logger.error({ err, entryId }, 'invalid stream payload, sending to DLQ');
        await redisClient.redis.xadd(DLQ, '*', 'reason', 'parse_error', 'fields', JSON.stringify(fields));
        await redisClient.redis.xack(STREAM, GROUP, entryId);
        return;
    }
    try {
        await processSignal(payload);
        await redisClient.redis.xack(STREAM, GROUP, entryId);
    } catch (err) {
        logger.error({ err: err.message, entryId, vehicleId: payload?.vehicleId }, 'processing failed');
        // Obtenemos número de entregas para decidir DLQ
        const pending = await redisClient.redis.xpending(STREAM, GROUP, entryId, entryId, 1).catch(() => null);
        const deliveries = pending && pending[0] ? pending[0][3] : 1;
        if (deliveries >= config.streams.maxRetries) {
            await redisClient.redis.xadd(DLQ, '*',
                'reason', 'max_retries',
                'error',  err.message || 'unknown',
                'data',   JSON.stringify(payload),
            );
            await redisClient.redis.xack(STREAM, GROUP, entryId);
            logger.warn({ entryId, deliveries }, 'message moved to DLQ');
        }
        // si no, dejamos sin ACK -> XREADGROUP lo re-entregará tras el visibility timeout
    }
}

async function pumpLoop() {
    const concurrency = config.streams.concurrency;
    const batchSize   = config.streams.batchSize;
    const blockMs     = config.streams.blockMs;

    // sliding window de promesas en vuelo
    const inFlight = new Set();

    while (running) {
        if (inFlight.size >= concurrency) {
            await Promise.race(inFlight);
            continue;
        }
        let res;
        try {
            res = await redisClient.streamClient.xreadgroup(
                'GROUP', GROUP, CONSUMER,
                'COUNT', batchSize,
                'BLOCK', blockMs,
                'STREAMS', STREAM, '>',
            );
        } catch (err) {
            logger.error({ err: err.message }, 'xreadgroup failed');
            await new Promise((r) => setTimeout(r, 500));
            continue;
        }
        if (!res) continue; // timeout
        // res = [[stream, [[id, [field, value, ...]], ...]]]
        const entries = res[0][1];
        for (const [entryId, fields] of entries) {
            const p = processEntry(entryId, fields).finally(() => inFlight.delete(p));
            inFlight.add(p);
            if (inFlight.size >= concurrency) {
                await Promise.race(inFlight);
            }
        }
    }
    await Promise.all(inFlight);
}

async function bootstrap() {
    await redisClient.ensureConsumerGroup(STREAM, GROUP);
    logger.info({ stream: STREAM, group: GROUP, consumer: CONSUMER }, 'CCS worker started');
    await pumpLoop();
}

const shutdown = async (signal) => {
    logger.info({ signal }, 'worker shutting down');
    running = false;
    setTimeout(async () => {
        await dbPool.close().catch(() => null);
        await redisClient.close().catch(() => null);
        process.exit(0);
    }, 1000);
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));

bootstrap().catch((err) => {
    logger.fatal({ err }, 'worker failed');
    process.exit(1);
});
