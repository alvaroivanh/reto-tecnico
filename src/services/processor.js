'use strict';

const { withTransaction, query } = require('../db/pool');
const ruleService = require('./ruleService');
const ruleEngine = require('./ruleEngine');
const actionExecutor = require('./actionExecutor');
const signalService = require('./signalService');
const logger = require('../lib/logger');

/**
 * Procesa una señal: persiste, evalúa reglas, genera evento, ejecuta
 * acciones y persiste la traza completa en una transacción atómica.
 *
 * Devuelve la traza para tests y métricas.
 */
async function processSignal(signal) {
    const start = Date.now();

    // 1. Cargar reglas activas (con caché Redis)
    const rules = await ruleService.loadActiveRulesForVehicle(signal.vehicleId);

    // 2. Hacer match
    const matched = ruleEngine.matchRules(rules, signal);

    // 3. Persistir señal + eventos + ejecuciones de forma atómica
    const result = await withTransaction(async (client) => {
        const persistedSignal = await signalService.persistSignal(client, signal);

        const trace = {
            signalId: persistedSignal.id,
            recordedAt: persistedSignal.recorded_at,
            matchedRules: matched.length,
            events: [],
        };

        for (const rule of matched) {
            // Insertar evento
            const { rows: evRows } = await client.query(
                `INSERT INTO events (signal_id, signal_recorded_at, vehicle_id, rule_id, severity, description)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 RETURNING *`,
                [
                    persistedSignal.id,
                    persistedSignal.recorded_at,
                    signal.vehicleId,
                    rule.id,
                    rule.severity || 'WARNING',
                    `${rule.name} disparado por señal ${signal.type}`,
                ],
            );
            const event = evRows[0];

            // Cargar acciones asociadas a la regla
            const { rows: actions } = await client.query(
                `SELECT a.id, a.code, a.name, a.type, a.config, ra.params
                 FROM rule_actions ra
                 JOIN actions a ON a.id = ra.action_id
                 WHERE ra.rule_id = $1`,
                [rule.id],
            );

            // Crear ejecuciones en estado PENDING
            const executions = [];
            for (const action of actions) {
                const { rows: execRows } = await client.query(
                    `INSERT INTO action_executions (event_id, action_id, status, attempts)
                     VALUES ($1, $2, 'PENDING', 0)
                     RETURNING id, action_id`,
                    [event.id, action.id],
                );
                executions.push({ executionId: execRows[0].id, action });
            }

            trace.events.push({
                eventId: event.id,
                ruleId: rule.id,
                severity: event.severity,
                executions: executions.length,
                actions: executions.map((e) => e.action.code),
                _executions: executions, // usado fuera de la transacción
                _ownerId: rule.owner_id,
            });
        }

        return { persistedSignal, trace };
    });

    // 4. Ejecutar las acciones FUERA de la transacción (paralelo, side effects).
    //    Cada ejecución actualiza su fila a SUCCESS / FAILED.
    const allRuns = [];
    for (const ev of result.trace.events) {
        for (const { executionId, action } of ev._executions) {
            allRuns.push((async () => {
                const t0 = Date.now();
                await query(
                    `UPDATE action_executions SET status = 'RUNNING', started_at = now(), attempts = attempts + 1 WHERE id = $1`,
                    [executionId],
                );
                const ctx = { eventId: ev.eventId, ruleId: ev.ruleId, ownerId: ev._ownerId };
                const out = await actionExecutor.executeAction(action, ctx);
                const ms = Date.now() - t0;
                await query(
                    `UPDATE action_executions
                       SET status      = $2,
                           completed_at = now(),
                           duration_ms  = $3,
                           response     = $4,
                           error        = $5
                     WHERE id = $1`,
                    [
                        executionId,
                        out.ok ? 'SUCCESS' : 'FAILED',
                        ms,
                        out.response ? JSON.stringify(out.response) : null,
                        out.ok ? null : out.error,
                    ],
                );
                return { executionId, ok: out.ok, ms };
            })());
        }
    }

    const runs = await Promise.all(allRuns);

    const totalMs = Date.now() - start;
    logger.info(
        {
            vehicleId: signal.vehicleId,
            type: signal.type,
            matched: result.trace.matchedRules,
            execs: runs.length,
            totalMs,
        },
        'signal processed',
    );

    // strip internals before returning
    result.trace.events.forEach((e) => { delete e._executions; delete e._ownerId; });
    return { ...result.trace, totalMs };
}

module.exports = { processSignal };
