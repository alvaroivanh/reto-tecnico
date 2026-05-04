'use strict';

const express = require('express');
const { pool } = require('../../db/pool');
const { redis } = require('../../redis/client');
const { asyncHandler } = require('../middleware/errorHandler');

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
    res.json({ status: 'ok', service: 'ccs', time: new Date().toISOString() });
}));

router.get('/ready', asyncHandler(async (req, res) => {
    const status = { db: 'down', redis: 'down' };
    try { await pool.query('SELECT 1'); status.db = 'up'; } catch (_) {}
    try { const pong = await redis.ping(); status.redis = pong === 'PONG' ? 'up' : 'down'; } catch (_) {}
    const ready = status.db === 'up' && status.redis === 'up';
    res.status(ready ? 200 : 503).json({ ready, ...status });
}));

module.exports = router;
