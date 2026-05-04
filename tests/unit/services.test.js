'use strict';

require('../api/setup');

const dbMock = require('../../src/db/pool');
const redisMock = require('../../src/redis/client');
const ruleService   = require('../../src/services/ruleService');
const vehicleService = require('../../src/services/vehicleService');
const signalService  = require('../../src/services/signalService');
const actionService  = require('../../src/services/actionService');

const OWNER_ID   = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const VEHICLE_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const RULE_ID    = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

beforeEach(() => {
    redisMock.__mocks.get.mockReset().mockResolvedValue(null);
    redisMock.__mocks.set.mockReset().mockResolvedValue('OK');
    redisMock.__mocks.del.mockReset().mockResolvedValue(1);
});

describe('ruleService', () => {
    test('loadActiveRulesForVehicle usa cache si está disponible', async () => {
        const cached = JSON.stringify([{ id: RULE_ID, signal_type: 'PANIC_BUTTON' }]);
        redisMock.__mocks.get.mockResolvedValue(cached);
        const rules = await ruleService.loadActiveRulesForVehicle(VEHICLE_ID);
        expect(rules).toHaveLength(1);
        expect(rules[0].id).toBe(RULE_ID);
    });

    test('loadActiveRulesForVehicle consulta BD y guarda en cache', async () => {
        dbMock.__state.__queryImpl = async () => ({
            rows: [{ id: RULE_ID, signal_type: 'PANIC_BUTTON', enabled: true }],
            rowCount: 1,
        });
        const rules = await ruleService.loadActiveRulesForVehicle(VEHICLE_ID);
        expect(rules).toHaveLength(1);
        expect(redisMock.__mocks.set).toHaveBeenCalled();
    });

    test('createRule inserta y asocia acciones', async () => {
        let inserted = 0;
        dbMock.__state.__queryImpl = async (sql, params) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (s.startsWith('INSERT INTO rules')) {
                return { rows: [{ id: RULE_ID, owner_id: OWNER_ID, vehicle_id: params[1], signal_type: params[4] }], rowCount: 1 };
            }
            if (s.startsWith('INSERT INTO rule_actions')) {
                inserted++;
                return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
        };
        const rule = await ruleService.createRule({
            ownerId: OWNER_ID,
            vehicleId: VEHICLE_ID,
            name: 'Test',
            signalType: 'PANIC_BUTTON',
            condition: { operator: 'eq', field: 'pressed', value: true },
            actions: [{ actionId: '11111111-1111-1111-1111-111111111111' }],
        });
        expect(rule.id).toBe(RULE_ID);
        expect(inserted).toBe(1);
    });

    test('getRule retorna null si no existe', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [], rowCount: 0 });
        const rule = await ruleService.getRule(RULE_ID);
        expect(rule).toBeNull();
    });

    test('invalidateCache global usa SCAN+DEL', async () => {
        redisMock.redis.scan = jest.fn()
            .mockResolvedValueOnce(['0', ['rules:vehicle:1', 'rules:vehicle:2']]);
        await ruleService.invalidateCache();
        expect(redisMock.redis.scan).toHaveBeenCalled();
    });

    test('loadActionsForRule retorna las acciones asociadas', async () => {
        dbMock.__state.__queryImpl = async () => ({
            rows: [{ id: 'a1', code: 'NOTIFY_OWNER', type: 'NOTIFY_OWNER', config: {}, params: {} }],
            rowCount: 1,
        });
        const actions = await ruleService.loadActionsForRule(RULE_ID);
        expect(actions).toHaveLength(1);
    });
});

describe('vehicleService', () => {
    test('createVehicle con owner inline crea owner y vehículo', async () => {
        let createdOwner = false;
        let createdVehicle = false;
        dbMock.__state.__queryImpl = async (sql) => {
            if (/INSERT INTO owners/.test(sql)) { createdOwner = true; return { rows: [{ id: OWNER_ID }], rowCount: 1 }; }
            if (/INSERT INTO vehicles/.test(sql)) { createdVehicle = true; return { rows: [{ id: VEHICLE_ID }], rowCount: 1 }; }
            return { rows: [], rowCount: 0 };
        };
        const v = await vehicleService.createVehicle({
            owner: { name: 'X', email: 'x@y.co' },
            plate: 'TEST-001',
            type: 'TRUCK',
        });
        expect(createdOwner).toBe(true);
        expect(createdVehicle).toBe(true);
        expect(v.id).toBe(VEHICLE_ID);
    });

    test('ensureOwner falla si no existe', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [], rowCount: 0 });
        await expect(vehicleService.ensureOwner({ ownerId: OWNER_ID })).rejects.toMatchObject({ status: 404 });
    });

    test('listEventsForVehicle aplica límite con clamp', async () => {
        let limitArg;
        dbMock.__state.__queryImpl = async (sql, params) => {
            limitArg = params[1];
            return { rows: [], rowCount: 0 };
        };
        await vehicleService.listEventsForVehicle(VEHICLE_ID, 10000);
        expect(limitArg).toBe(500); // clamp superior
    });
});

describe('signalService', () => {
    test('ingestSignal publica en Redis Stream y devuelve traceId', async () => {
        const out = await signalService.ingestSignal({
            vehicleId: VEHICLE_ID,
            type: 'PANIC_BUTTON',
            payload: { pressed: true },
        });
        expect(out.streamId).toBe('1-0');
        expect(out.signal.traceId).toBeDefined();
        expect(redisMock.__mocks.xadd).toHaveBeenCalled();
    });

    test('listSignals construye SQL con filtros', async () => {
        let captured;
        dbMock.__state.__queryImpl = async (sql, params) => {
            captured = { sql, params };
            return { rows: [], rowCount: 0 };
        };
        await signalService.listSignals({ vehicleId: VEHICLE_ID, type: 'GPS', limit: 5 });
        expect(captured.sql).toMatch(/WHERE vehicle_id = \$1 AND type = \$2/);
        expect(captured.params).toEqual([VEHICLE_ID, 'GPS', 5]);
    });
});

describe('actionService', () => {
    test('listActions ordena por código', async () => {
        let sql;
        dbMock.__state.__queryImpl = async (q) => { sql = q; return { rows: [], rowCount: 0 }; };
        await actionService.listActions();
        expect(sql).toMatch(/ORDER BY code/);
    });

    test('listExecutions filtra por status y eventId', async () => {
        let captured;
        dbMock.__state.__queryImpl = async (sql, params) => {
            captured = { sql, params };
            return { rows: [], rowCount: 0 };
        };
        await actionService.listExecutions({ status: 'SUCCESS', eventId: 'ev-1', limit: 5 });
        expect(captured.sql).toMatch(/ae.status = \$1/);
        expect(captured.sql).toMatch(/ae.event_id = \$2/);
        expect(captured.params).toEqual(['SUCCESS', 'ev-1', 5]);
    });
});
