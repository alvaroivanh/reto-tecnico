'use strict';

const { createApp } = require('./api/app');
const config = require('./config');
const logger = require('./lib/logger');
const dbPool = require('./db/pool');
const redisClient = require('./redis/client');

async function bootstrap() {
    // Asegura grupo de consumidores en Redis Stream desde la API
    // (idempotente; el worker también lo intenta).
    try {
        await redisClient.ensureConsumerGroup(config.streams.signals, config.streams.consumerGroup);
    } catch (err) {
        logger.warn({ err: err.message }, 'consumer group setup deferred');
    }

    const app = createApp();
    const server = app.listen(config.port, () => {
        logger.info({ port: config.port }, 'CCS API listening');
    });

    const shutdown = async (signal) => {
        logger.info({ signal }, 'shutting down API');
        server.close();
        await dbPool.close().catch(() => null);
        await redisClient.close().catch(() => null);
        process.exit(0);
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT',  () => shutdown('SIGINT'));
}

bootstrap().catch((err) => {
    logger.fatal({ err }, 'failed to start API');
    process.exit(1);
});
