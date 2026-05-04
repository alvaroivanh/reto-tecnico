'use strict';

require('../api/setup'); // reutiliza los mocks de db y redis

const dbMock = require('../../src/db/pool');
const ruleService = require('../../src/services/ruleService');
const { processSignal } = require('../../src/services/processor');

const VEHICLE_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const RULE_ID    = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

describe('processSignal (end-to-end pipeline)', () => {
    beforeEach(() => {
        // No reglas en caché Redis; las pedimos a la "base"
        jest.spyOn(ruleService, 'loadActiveRulesForVehicle').mockResolvedValue([
            {
                id: RULE_ID,
                owner_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                vehicle_id: VEHICLE_ID,
                signal_type: 'PANIC_BUTTON',
                condition: { operator: 'eq', field: 'pressed', value: true },
                severity: 'CRITICAL',
                priority: 1,
                enabled: true,
                name: 'Pánico',
            },
        ]);
    });

    afterEach(() => jest.restoreAllMocks());

    test('PANIC_BUTTON: persiste señal, crea evento y ejecuta acciones', async () => {
        const inserts = { signals: 0, events: 0, executions: 0, runUpdates: 0 };
        dbMock.__state.__queryImpl = async (sql, params) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (s.startsWith('INSERT INTO signals')) {
                inserts.signals++;
                return { rows: [{ id: 99, recorded_at: new Date().toISOString() }], rowCount: 1 };
            }
            if (s.startsWith('INSERT INTO events')) {
                inserts.events++;
                return { rows: [{
                    id: 'event-1', signal_id: 99, vehicle_id: VEHICLE_ID, rule_id: RULE_ID, severity: params[4],
                }], rowCount: 1 };
            }
            if (s.startsWith('SELECT a.id, a.code, a.name, a.type, a.config, ra.params')) {
                return { rows: [
                    { id: 'a1', code: 'NOTIFY_OWNER',     type: 'NOTIFY_OWNER',     config: {}, params: { message: 'go' } },
                    { id: 'a2', code: 'ALERT_AUTHORITIES', type: 'ALERT_AUTHORITIES', config: {}, params: {} },
                ], rowCount: 2 };
            }
            if (s.startsWith('INSERT INTO action_executions')) {
                inserts.executions++;
                return { rows: [{ id: `exec-${inserts.executions}`, action_id: params[1] }], rowCount: 1 };
            }
            if (s.startsWith('UPDATE action_executions')) {
                inserts.runUpdates++;
                return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
        };

        const trace = await processSignal({
            vehicleId: VEHICLE_ID,
            type: 'PANIC_BUTTON',
            payload: { pressed: true },
            recordedAt: new Date().toISOString(),
        });

        expect(trace.matchedRules).toBe(1);
        expect(trace.events).toHaveLength(1);
        expect(trace.events[0].executions).toBe(2);
        expect(inserts.signals).toBe(1);
        expect(inserts.events).toBe(1);
        expect(inserts.executions).toBe(2);
        // Cada ejecución dispara: 1 UPDATE -> RUNNING, 1 UPDATE -> SUCCESS/FAILED
        expect(inserts.runUpdates).toBe(4);
        expect(trace.totalMs).toBeGreaterThanOrEqual(0);
    });

    test('señal sin match no genera eventos pero persiste', async () => {
        ruleService.loadActiveRulesForVehicle.mockResolvedValue([]);
        const inserts = { signals: 0, events: 0 };
        dbMock.__state.__queryImpl = async (sql) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (s.startsWith('INSERT INTO signals')) { inserts.signals++; return { rows: [{ id: 1, recorded_at: new Date().toISOString() }], rowCount: 1 }; }
            if (s.startsWith('INSERT INTO events'))  { inserts.events++; }
            return { rows: [], rowCount: 0 };
        };

        const trace = await processSignal({
            vehicleId: VEHICLE_ID,
            type: 'GPS',
            payload: { lat: 0, lng: 0 },
            recordedAt: new Date().toISOString(),
        });
        expect(trace.matchedRules).toBe(0);
        expect(trace.events).toEqual([]);
        expect(inserts.signals).toBe(1);
        expect(inserts.events).toBe(0);
    });

    test('PANIC_BUTTON con pressed=false NO dispara la regla', async () => {
        const inserts = { events: 0 };
        dbMock.__state.__queryImpl = async (sql) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (s.startsWith('INSERT INTO signals')) return { rows: [{ id: 2, recorded_at: new Date().toISOString() }], rowCount: 1 };
            if (s.startsWith('INSERT INTO events')) inserts.events++;
            return { rows: [], rowCount: 0 };
        };
        const trace = await processSignal({
            vehicleId: VEHICLE_ID,
            type: 'PANIC_BUTTON',
            payload: { pressed: false },
            recordedAt: new Date().toISOString(),
        });
        expect(trace.matchedRules).toBe(0);
        expect(inserts.events).toBe(0);
    });
});
