'use strict';

const { query, withTransaction } = require('../db/pool');
const logger = require('../lib/logger');

async function ensureOwner(input) {
    if (input.ownerId) {
        const { rows } = await query('SELECT id FROM owners WHERE id = $1', [input.ownerId]);
        if (rows[0]) return input.ownerId;
        throw Object.assign(new Error('owner not found'), { status: 404 });
    }
    if (!input.owner) {
        throw Object.assign(new Error('owner data required'), { status: 400 });
    }
    const { rows } = await query(
        `INSERT INTO owners (name, email, phone) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone
         RETURNING id`,
        [input.owner.name, input.owner.email, input.owner.phone || null],
    );
    return rows[0].id;
}

async function createVehicle(input) {
    return withTransaction(async (client) => {
        // Resolve ownerId (existing or upsert).
        let ownerId = input.ownerId;
        if (!ownerId) {
            const { rows: o } = await client.query(
                `INSERT INTO owners (name, email, phone) VALUES ($1, $2, $3)
                 ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone
                 RETURNING id`,
                [input.owner.name, input.owner.email, input.owner.phone || null],
            );
            ownerId = o[0].id;
        }
        const { rows } = await client.query(
            `INSERT INTO vehicles (owner_id, plate, type, brand, model, year)
             VALUES ($1,$2,$3,$4,$5,$6)
             RETURNING *`,
            [ownerId, input.plate, input.type, input.brand || null, input.model || null, input.year || null],
        );
        const vehicle = rows[0];

        if (input.device) {
            await client.query(
                `INSERT INTO vehicle_devices (vehicle_id, device_uid, model, status)
                 VALUES ($1, $2, $3, COALESCE($4, 'ACTIVE'))
                 ON CONFLICT (device_uid) DO NOTHING`,
                [vehicle.id, input.device.deviceUid, input.device.model || null, input.device.status || null],
            );
        }
        logger.info({ vehicleId: vehicle.id }, 'vehicle created');
        return vehicle;
    });
}

async function getVehicle(id) {
    const { rows } = await query('SELECT * FROM vehicles WHERE id = $1', [id]);
    return rows[0] || null;
}

async function listEventsForVehicle(vehicleId, limit = 50) {
    const { rows } = await query(
        `SELECT e.*, r.name AS rule_name
         FROM events e
         JOIN rules r ON r.id = e.rule_id
         WHERE e.vehicle_id = $1
         ORDER BY e.occurred_at DESC
         LIMIT $2`,
        [vehicleId, Math.min(Math.max(limit, 1), 500)],
    );
    return rows;
}

module.exports = { createVehicle, getVehicle, listEventsForVehicle, ensureOwner };
