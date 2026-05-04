'use strict';

const { query } = require('../db/pool');
const { publishSignal } = require('../redis/client');
const config = require('../config');
const logger = require('../lib/logger');

/**
 * Recibe la señal por la API y la publica en Redis Stream.
 * No persiste todavía: el worker es responsable de la persistencia para
 * mantener el path de ingestión sub-milisegundo.
 *
 * Devuelve { ack: true, streamId } y la señal completa con id correlacional.
 */
async function ingestSignal(input) {
    // Validación ligera de existencia de vehículo: en hot-path usamos cache opcional.
    // Para mantener latencia baja, validamos por FK al persistir en el worker.
    const signal = {
        vehicleId: input.vehicleId,
        deviceId: input.deviceId || null,
        type: input.type,
        payload: input.payload || {},
        recordedAt: input.recordedAt || new Date().toISOString(),
        receivedAt: new Date().toISOString(),
        traceId: input.traceId || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    };

    const streamId = await publishSignal(config.streams.signals, signal);
    logger.debug({ streamId, type: signal.type, vehicleId: signal.vehicleId }, 'signal published');
    return { streamId, signal };
}

async function persistSignal(client, signal) {
    const { rows } = await client.query(
        `INSERT INTO signals (vehicle_id, device_id, type, payload, recorded_at)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, recorded_at`,
        [signal.vehicleId, signal.deviceId, signal.type, JSON.stringify(signal.payload || {}), signal.recordedAt],
    );
    return rows[0];
}

async function listSignals({ vehicleId, type, limit = 50 }) {
    const params = [];
    let where = '';
    if (vehicleId) { params.push(vehicleId); where += `${where ? ' AND' : ' WHERE'} vehicle_id = $${params.length}`; }
    if (type)      { params.push(type);      where += `${where ? ' AND' : ' WHERE'} type = $${params.length}`; }
    params.push(Math.min(Math.max(limit, 1), 500));
    const sql = `SELECT * FROM signals${where} ORDER BY recorded_at DESC LIMIT $${params.length}`;
    const { rows } = await query(sql, params);
    return rows;
}

module.exports = { ingestSignal, persistSignal, listSignals };
