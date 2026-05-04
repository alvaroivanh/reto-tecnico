'use strict';

const logger = require('../lib/logger');

/**
 * Ejecutor de acciones: SIMULA cada efecto lateral (notificaciones, llamadas,
 * etc.) sin depender de proveedores externos para el ejercicio.
 *
 * Cada ejecutor recibe (action, context) y debe retornar { ok, response, error }.
 * En entornos reales se reemplazarían por integraciones (Twilio, FCM, etc.).
 */

function simulatedDelay(min, max) {
    const ms = min + Math.floor(Math.random() * (max - min));
    return new Promise((r) => setTimeout(r, ms));
}

const handlers = {
    NOTIFY_OWNER: async (action, ctx) => {
        await simulatedDelay(20, 80);
        return { ok: true, response: { channel: 'push', delivered: true, owner: ctx.ownerId, ruleId: ctx.ruleId } };
    },
    ALERT_AUTHORITIES: async (action, ctx) => {
        await simulatedDelay(50, 150);
        return { ok: true, response: { agency: action.params?.agency || 'POLICIA', case: ctx.eventId } };
    },
    CALL_EMERGENCY: async (action) => {
        await simulatedDelay(100, 200);
        return { ok: true, response: { phone: action.config?.phone || '123', established: true } };
    },
    SEND_SMS: async (action, ctx) => {
        await simulatedDelay(30, 80);
        return { ok: true, response: { to: ctx.ownerPhone || 'unknown', message: action.params?.message || 'Alerta CCS' } };
    },
    SEND_EMAIL: async (action, ctx) => {
        await simulatedDelay(20, 60);
        return { ok: true, response: { to: ctx.ownerEmail || 'unknown', subject: 'Alerta CCS' } };
    },
    WEBHOOK: async (action) => {
        await simulatedDelay(40, 120);
        return { ok: true, response: { url: action.config?.url, status: 200 } };
    },
};

async function executeAction(action, context) {
    const handler = handlers[action.type];
    if (!handler) {
        return { ok: false, error: `unsupported action type ${action.type}` };
    }
    try {
        return await handler(action, context);
    } catch (err) {
        logger.error({ err, action: action.code }, 'action execution failed');
        return { ok: false, error: err.message };
    }
}

module.exports = { executeAction, handlers };
