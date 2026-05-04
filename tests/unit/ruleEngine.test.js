'use strict';

const { evaluate, matchRules, getField, compare } = require('../../src/services/ruleEngine');

describe('ruleEngine.evaluate', () => {
    test('condición vacía siempre evalúa true', () => {
        expect(evaluate({}, {})).toBe(true);
        expect(evaluate(null, {})).toBe(true);
    });

    test('eq compara estricto', () => {
        expect(evaluate({ operator: 'eq', field: 'pressed', value: true }, { pressed: true })).toBe(true);
        expect(evaluate({ operator: 'eq', field: 'pressed', value: true }, { pressed: false })).toBe(false);
        expect(evaluate({ operator: 'eq', field: 'pressed', value: true }, {})).toBe(false);
    });

    test('neq invierte eq', () => {
        expect(evaluate({ operator: 'neq', field: 'a', value: 1 }, { a: 2 })).toBe(true);
        expect(evaluate({ operator: 'neq', field: 'a', value: 1 }, { a: 1 })).toBe(false);
    });

    test('comparadores numéricos', () => {
        expect(evaluate({ operator: 'gt',  field: 'kmh', value: 80 }, { kmh: 90 })).toBe(true);
        expect(evaluate({ operator: 'gte', field: 'kmh', value: 80 }, { kmh: 80 })).toBe(true);
        expect(evaluate({ operator: 'lt',  field: 'kmh', value: 80 }, { kmh: 70 })).toBe(true);
        expect(evaluate({ operator: 'lte', field: 'kmh', value: 80 }, { kmh: 80 })).toBe(true);
        expect(evaluate({ operator: 'gt',  field: 'kmh', value: 80 }, { kmh: 'fast' })).toBe(false);
    });

    test('in / nin', () => {
        expect(evaluate({ operator: 'in',  field: 'state', value: ['ON','OFF'] }, { state: 'ON' })).toBe(true);
        expect(evaluate({ operator: 'nin', field: 'state', value: ['ON','OFF'] }, { state: 'OFF' })).toBe(false);
        expect(evaluate({ operator: 'in',  field: 'state', value: 'not-array'  }, { state: 'ON' })).toBe(false);
    });

    test('exists detecta presencia', () => {
        expect(evaluate({ operator: 'exists', field: 'temp', value: true  }, { temp: 4 })).toBe(true);
        expect(evaluate({ operator: 'exists', field: 'temp', value: false }, {})).toBe(true);
        expect(evaluate({ operator: 'exists', field: 'temp', value: true  }, {})).toBe(false);
    });

    test('and / or / not anidados', () => {
        const cond = {
            operator: 'and',
            conditions: [
                { operator: 'gt', field: 'kmh', value: 80 },
                { operator: 'or', conditions: [
                    { operator: 'eq', field: 'cargo.alarm', value: true },
                    { operator: 'lt', field: 'cargo.temperature', value: 0 },
                ]},
            ],
        };
        expect(evaluate(cond, { kmh: 90, cargo: { alarm: true,  temperature: 5  } })).toBe(true);
        expect(evaluate(cond, { kmh: 90, cargo: { alarm: false, temperature: -1 } })).toBe(true);
        expect(evaluate(cond, { kmh: 90, cargo: { alarm: false, temperature: 5  } })).toBe(false);
        expect(evaluate(cond, { kmh: 50, cargo: { alarm: true,  temperature: -5 } })).toBe(false);

        expect(evaluate({ operator: 'not', condition: { operator: 'eq', field: 'a', value: 1 } }, { a: 2 })).toBe(true);
    });

    test('operador desconocido o sin operador da false', () => {
        expect(evaluate({ field: 'a', value: 1 }, { a: 1 })).toBe(false);
        expect(evaluate({ operator: 'unknown' }, {})).toBe(false);
    });

    test('getField soporta dot-notation y maneja undefined', () => {
        expect(getField({ a: { b: { c: 5 } } }, 'a.b.c')).toBe(5);
        expect(getField({ a: null }, 'a.b')).toBeUndefined();
        expect(getField({}, '')).toBeUndefined();
    });

    test('compare maneja operador desconocido', () => {
        expect(compare('xxx', 1, 1)).toBe(false);
    });
});

describe('ruleEngine.matchRules', () => {
    const rules = [
        { id: 'r1', signal_type: 'PANIC_BUTTON', enabled: true,  priority: 10, condition: { operator: 'eq', field: 'pressed', value: true } },
        { id: 'r2', signal_type: 'PANIC_BUTTON', enabled: false, priority: 1,  condition: {} },
        { id: 'r3', signal_type: 'SPEED',        enabled: true,  priority: 5,  condition: { operator: 'gt', field: 'kmh', value: 80 } },
        { id: 'r4', signal_type: 'PANIC_BUTTON', enabled: true,  priority: 1,  condition: {} }, // catch-all
    ];

    test('filtra por tipo y enabled', () => {
        const matched = matchRules(rules, { type: 'SPEED', payload: { kmh: 90 } });
        expect(matched).toHaveLength(1);
        expect(matched[0].id).toBe('r3');
    });

    test('PANIC_BUTTON dispara reglas habilitadas y respeta prioridad', () => {
        const matched = matchRules(rules, { type: 'PANIC_BUTTON', payload: { pressed: true } });
        expect(matched.map((r) => r.id)).toEqual(['r4', 'r1']); // priority 1 antes que 10
    });

    test('lista vacía o no-array retorna []', () => {
        expect(matchRules([], { type: 'GPS', payload: {} })).toEqual([]);
        expect(matchRules(null, { type: 'GPS', payload: {} })).toEqual([]);
    });
});
