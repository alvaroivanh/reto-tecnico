'use strict';

/**
 * Motor de reglas declarativo basado en JSON.
 *
 * Operadores soportados:
 *   - Comparación: eq, neq, gt, gte, lt, lte, in, nin, exists
 *   - Lógicos:     and, or, not
 *
 * Una regla es un árbol:
 *   { operator: "eq",  field: "pressed", value: true }
 *   { operator: "and", conditions: [ ... ] }
 *
 * `field` admite dot-notation contra `signal.payload`
 * (ej. "location.lat", "cargo.temperature").
 */

const COMPARISON = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'exists']);
const LOGICAL = new Set(['and', 'or', 'not']);

function getField(payload, path) {
    if (!path) return undefined;
    const parts = String(path).split('.');
    let cur = payload;
    for (const p of parts) {
        if (cur === null || cur === undefined) return undefined;
        cur = cur[p];
    }
    return cur;
}

function compare(operator, left, right) {
    switch (operator) {
        case 'eq':     return left === right;
        case 'neq':    return left !== right;
        case 'gt':     return typeof left === 'number' && typeof right === 'number' && left >  right;
        case 'gte':    return typeof left === 'number' && typeof right === 'number' && left >= right;
        case 'lt':     return typeof left === 'number' && typeof right === 'number' && left <  right;
        case 'lte':    return typeof left === 'number' && typeof right === 'number' && left <= right;
        case 'in':     return Array.isArray(right) && right.includes(left);
        case 'nin':    return Array.isArray(right) && !right.includes(left);
        case 'exists': return (left !== undefined && left !== null) === Boolean(right);
        default:       return false;
    }
}

/**
 * Evalúa una condición contra un payload.
 * Una condición vacía o nula se considera siempre verdadera (regla por tipo de señal).
 */
function evaluate(condition, payload) {
    if (!condition || typeof condition !== 'object') return true;
    if (Object.keys(condition).length === 0) return true;

    const { operator } = condition;
    if (!operator) return false;

    if (LOGICAL.has(operator)) {
        if (operator === 'not') {
            return !evaluate(condition.condition, payload);
        }
        const list = Array.isArray(condition.conditions) ? condition.conditions : [];
        if (operator === 'and') return list.every((c) => evaluate(c, payload));
        if (operator === 'or')  return list.some((c)  => evaluate(c, payload));
    }

    if (COMPARISON.has(operator)) {
        const left = getField(payload, condition.field);
        return compare(operator, left, condition.value);
    }

    return false;
}

/**
 * Dado un conjunto de reglas y una señal, retorna las reglas que disparan.
 * Reglas se filtran primero por signal_type, luego se ordenan por prioridad
 * ASC (1 = más alta).
 */
function matchRules(rules, signal) {
    if (!Array.isArray(rules) || rules.length === 0) return [];
    return rules
        .filter((r) => r.enabled !== false && r.signal_type === signal.type)
        .filter((r) => evaluate(r.condition, signal.payload || {}))
        .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

module.exports = { evaluate, matchRules, getField, compare };
