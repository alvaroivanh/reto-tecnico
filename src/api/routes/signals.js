'use strict';

const express = require('express');
const Joi = require('joi');
const validate = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const signalService = require('../../services/signalService');

const router = express.Router();

const SIGNAL_TYPES = [
    'GPS', 'SPEED', 'HEADING', 'CARGO_STATE', 'CARGO_TEMPERATURE',
    'PLANNED_STOP', 'UNPLANNED_STOP', 'ACCIDENT', 'PANIC_BUTTON', 'MOBILE_APP_EMERGENCY',
];

const ingestSchema = Joi.object({
    vehicleId:  Joi.string().uuid().required(),
    deviceId:   Joi.string().uuid().optional().allow(null),
    type:       Joi.string().valid(...SIGNAL_TYPES).required(),
    payload:    Joi.object().unknown(true).default({}),
    recordedAt: Joi.date().iso().optional(),
    traceId:    Joi.string().max(80).optional(),
});

router.post('/', validate(ingestSchema), asyncHandler(async (req, res) => {
    const { streamId, signal } = await signalService.ingestSignal(req.body);
    res.status(202).json({ accepted: true, streamId, traceId: signal.traceId });
}));

router.get('/', asyncHandler(async (req, res) => {
    const items = await signalService.listSignals({
        vehicleId: req.query.vehicleId,
        type:      req.query.type,
        limit:     parseInt(req.query.limit || '50', 10),
    });
    res.json({ items, count: items.length });
}));

module.exports = router;
