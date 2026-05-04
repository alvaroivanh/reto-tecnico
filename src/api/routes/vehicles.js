'use strict';

const express = require('express');
const Joi = require('joi');
const validate = require('../middleware/validate');
const { asyncHandler } = require('../middleware/errorHandler');
const vehicleService = require('../../services/vehicleService');

const router = express.Router();

const ownerSchema = Joi.object({
    name:  Joi.string().min(2).max(120).required(),
    email: Joi.string().email().required(),
    phone: Joi.string().max(40).optional(),
});

const deviceSchema = Joi.object({
    deviceUid: Joi.string().min(3).max(80).required(),
    model:     Joi.string().max(80).optional(),
    status:    Joi.string().valid('ACTIVE', 'INACTIVE', 'FAULTY').optional(),
});

const createVehicleSchema = Joi.object({
    ownerId: Joi.string().uuid().optional(),
    owner:   ownerSchema.optional(),
    plate:   Joi.string().min(3).max(20).required(),
    type:    Joi.string().valid('TRUCK', 'PUBLIC', 'PRIVATE', 'MOTORCYCLE').required(),
    brand:   Joi.string().max(60).optional(),
    model:   Joi.string().max(60).optional(),
    year:    Joi.number().integer().min(1950).max(2100).optional(),
    device:  deviceSchema.optional(),
}).or('ownerId', 'owner');

router.post('/', validate(createVehicleSchema), asyncHandler(async (req, res) => {
    const vehicle = await vehicleService.createVehicle(req.body);
    res.status(201).json(vehicle);
}));

router.get('/:id', asyncHandler(async (req, res) => {
    const vehicle = await vehicleService.getVehicle(req.params.id);
    if (!vehicle) return res.status(404).json({ error: 'not_found' });
    res.json(vehicle);
}));

router.get('/:id/events', asyncHandler(async (req, res) => {
    const limit = parseInt(req.query.limit || '50', 10);
    const events = await vehicleService.listEventsForVehicle(req.params.id, limit);
    res.json({ items: events, count: events.length });
}));

module.exports = router;
