'use strict';

const Redis = require('ioredis');
const config = require('../config');
const logger = require('../lib/logger');

function createClient(suffix = '') {
    const client = new Redis(config.redis.url, {
        maxRetriesPerRequest: null,
        enableReadyCheck: true,
        connectionName: `ccs${suffix ? '-' + suffix : ''}`,
    });
    client.on('error', (err) => logger.error({ err }, 'redis error'));
    return client;
}

// Producer / general purpose client (commands and cache lookups).
const redis = createClient();

// Subscriber / blocking-stream consumer client must be separate because
// XREADGROUP with BLOCK occupies the connection.
const streamClient = createClient('stream');

async function ensureConsumerGroup(stream, group) {
    try {
        await redis.xgroup('CREATE', stream, group, '$', 'MKSTREAM');
        logger.info({ stream, group }, 'consumer group created');
    } catch (err) {
        if (err && err.message && err.message.includes('BUSYGROUP')) {
            return; // ya existe
        }
        throw err;
    }
}

async function publishSignal(stream, payload) {
    return redis.xadd(stream, '*', 'data', JSON.stringify(payload));
}

async function close() {
    try { await redis.quit(); } catch (_) {}
    try { await streamClient.quit(); } catch (_) {}
}

module.exports = {
    redis,
    streamClient,
    ensureConsumerGroup,
    publishSignal,
    close,
};
