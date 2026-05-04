'use strict';

const express = require('express');
const Joi = require('joi');
const validate = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const ruleService = require('../../services/ruleService');

const router = express.Router();

const SIGNAL_TYPES = [
    'GPS', 'SPEED', 'HEADING', 'CARGO_STATE', 'CARGO_TEMPERATURE',
    'PLANNED_STOP', 'UNPLANNED_STOP', 'ACCIDENT', 'PANIC_BUTTON', 'MOBILE_APP_EMERGENCY',
];

const conditionSchema = Joi.object({
    operator:   Joi.string().valid(
        'eq','neq','gt','gte','lt','lte','in','nin','exists','and','or','not',
    ).required(),
    field:      Joi.string().optional(),
    value:      Joi.any().optional(),
    conditions: Joi.array().items(Joi.link('#cond')).optional(),
    condition:  Joi.link('#cond').optional(),
}).id('cond');

const createRuleSchema = Joi.object({
    ownerId:     Joi.string().uuid().required(),
    vehicleId:   Joi.string().uuid().optional().allow(null),
    name:        Joi.string().min(2).max(120).required(),
    description: Joi.string().max(500).optional(),
    signalType:  Joi.string().valid(...SIGNAL_TYPES).required(),
    condition:   conditionSchema.optional(),
    severity:    Joi.string().valid('INFO','WARNING','CRITICAL').default('WARNING'),
    priority:    Joi.number().integer().min(1).max(1000).default(100),
    enabled:     Joi.boolean().default(true),
    actions:     Joi.array().items(Joi.object({
        actionId: Joi.string().uuid().required(),
        params:   Joi.object().optional(),
    })).optional(),
});

router.post('/', validate(createRuleSchema), asyncHandler(async (req, res) => {
    const rule = await ruleService.createRule(req.body);
    res.status(201).json(rule);
}));

router.get('/:id', asyncHandler(async (req, res) => {
    const rule = await ruleService.getRule(req.params.id);
    if (!rule) return res.status(404).json({ error: 'not_found' });
    res.json(rule);
}));

module.exports = router;
