'use strict';

const { query, withTransaction } = require('../db/pool');
const { redis } = require('../redis/client');
const config = require('../config');
const logger = require('../lib/logger');

const CACHE_KEY_PREFIX = 'rules:vehicle:';

function cacheKey(vehicleId) {
    return `${CACHE_KEY_PREFIX}${vehicleId}`;
}

/**
 * Carga las reglas activas que aplican para un vehículo:
 *   - reglas con vehicle_id = X
 *   - reglas globales del owner del vehículo (vehicle_id IS NULL)
 *
 * Cacheadas en Redis con TTL configurable. La caché se invalida en createRule.
 */
async function loadActiveRulesForVehicle(vehicleId) {
    const key = cacheKey(vehicleId);
    const cached = await redis.get(key).catch(() => null);
    if (cached) {
        try {
            return JSON.parse(cached);
        } catch (_) { /* fallthrough */ }
    }

    const sql = `
        SELECT r.id, r.owner_id, r.vehicle_id, r.signal_type, r.condition,
               r.severity, r.priority, r.enabled, r.name, r.description
        FROM rules r
        JOIN vehicles v ON v.owner_id = r.owner_id
        WHERE v.id = $1
          AND r.enabled = TRUE
          AND (r.vehicle_id IS NULL OR r.vehicle_id = $1)
        ORDER BY r.priority ASC
    `;
    const { rows } = await query(sql, [vehicleId]);
    await redis.set(key, JSON.stringify(rows), 'EX', config.cache.rulesTtlSeconds).catch(() => null);
    return rows;
}

async function loadActionsForRule(ruleId) {
    const sql = `
        SELECT a.id, a.code, a.name, a.type, a.config, ra.params
        FROM rule_actions ra
        JOIN actions a ON a.id = ra.action_id
        WHERE ra.rule_id = $1
    `;
    const { rows } = await query(sql, [ruleId]);
    return rows;
}

async function invalidateCache(vehicleId) {
    if (vehicleId) {
        await redis.del(cacheKey(vehicleId)).catch(() => null);
        return;
    }
    // Invalidación global: borra todas las claves del prefijo.
    let cursor = '0';
    do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `${CACHE_KEY_PREFIX}*`, 'COUNT', 100);
        cursor = next;
        if (keys.length) await redis.del(...keys).catch(() => null);
    } while (cursor !== '0');
}

async function createRule(input) {
    return withTransaction(async (client) => {
        const sql = `
            INSERT INTO rules (owner_id, vehicle_id, name, description, signal_type, condition, severity, priority, enabled)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
            RETURNING *
        `;
        const params = [
            input.ownerId,
            input.vehicleId || null,
            input.name,
            input.description || null,
            input.signalType,
            JSON.stringify(input.condition || {}),
            input.severity || 'WARNING',
            input.priority ?? 100,
            input.enabled ?? true,
        ];
        const { rows } = await client.query(sql, params);
        const rule = rows[0];

        if (Array.isArray(input.actions) && input.actions.length > 0) {
            for (const a of input.actions) {
                await client.query(
                    `INSERT INTO rule_actions (rule_id, action_id, params) VALUES ($1, $2, $3)
                     ON CONFLICT DO NOTHING`,
                    [rule.id, a.actionId, JSON.stringify(a.params || {})],
                );
            }
        }
        // Invalidar caché afectada
        if (rule.vehicle_id) {
            await redis.del(cacheKey(rule.vehicle_id)).catch(() => null);
        } else {
            // regla global: invalidar todo (se reconstruye en demanda)
            await invalidateCache().catch(() => null);
        }
        logger.info({ ruleId: rule.id }, 'rule created');
        return rule;
    });
}

async function getRule(id) {
    const { rows } = await query('SELECT * FROM rules WHERE id = $1', [id]);
    return rows[0] || null;
}

module.exports = {
    loadActiveRulesForVehicle,
    loadActionsForRule,
    invalidateCache,
    createRule,
    getRule,
    cacheKey,
};
