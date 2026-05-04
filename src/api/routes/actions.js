'use strict';

const express = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const actionService = require('../../services/actionService');

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
    const items = await actionService.listActions();
    res.json({ items, count: items.length });
}));

router.get('/executions', asyncHandler(async (req, res) => {
    const items = await actionService.listExecutions({
        status:  req.query.status,
        eventId: req.query.eventId,
        limit:   parseInt(req.query.limit || '50', 10),
    });
    res.json({ items, count: items.length });
}));

module.exports = router;
