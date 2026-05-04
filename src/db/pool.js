'use strict';

const { Pool } = require('pg');
const config = require('../config');
const logger = require('../lib/logger');

const pool = new Pool({
    connectionString: config.db.url,
    max: config.db.poolMax,
    idleTimeoutMillis: config.db.idleTimeoutMs,
});

pool.on('error', (err) => {
    logger.error({ err }, 'PostgreSQL pool error');
});

async function query(text, params) {
    const start = Date.now();
    const res = await pool.query(text, params);
    const ms = Date.now() - start;
    if (ms > 200) {
        logger.warn({ ms, rows: res.rowCount, sql: text.slice(0, 200) }, 'slow query');
    }
    return res;
}

async function withTransaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) { /* noop */ }
        throw err;
    } finally {
        client.release();
    }
}

async function close() {
    await pool.end();
}

module.exports = { pool, query, withTransaction, close };
