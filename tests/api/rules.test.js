'use strict';

require('./setup');

const request = require('supertest');
const dbMock = require('../../src/db/pool');
const { createApp } = require('../../src/api/app');

const app = createApp();

const OWNER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const VEHICLE_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const RULE_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

describe('POST /rules', () => {
    test('crea regla con acciones', async () => {
        const calls = [];
        dbMock.__state.__queryImpl = async (sql, params) => {
            calls.push({ sql: sql.trim().split('\n')[0].slice(0, 60), params });
            if (/INSERT INTO rules/.test(sql)) {
                return { rows: [{ id: RULE_ID, owner_id: OWNER_ID, vehicle_id: params[1], signal_type: params[4] }], rowCount: 1 };
            }
            if (/INSERT INTO rule_actions/.test(sql)) {
                return { rows: [], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
        };

        const res = await request(app).post('/rules').send({
            ownerId: OWNER_ID,
            vehicleId: VEHICLE_ID,
            name: 'Botón de pánico',
            signalType: 'PANIC_BUTTON',
            condition: { operator: 'eq', field: 'pressed', value: true },
            severity: 'CRITICAL',
            priority: 1,
            actions: [
                { actionId: '11111111-1111-1111-1111-111111111111', params: { message: 'go' } },
                { actionId: '22222222-2222-2222-2222-222222222222' },
            ],
        });
        expect(res.status).toBe(201);
        expect(res.body.id).toBe(RULE_ID);
        expect(calls.filter((c) => /INSERT INTO rule_actions/.test(c.sql))).toHaveLength(2);
    });

    test('rechaza signalType inválido', async () => {
        const res = await request(app).post('/rules').send({
            ownerId: OWNER_ID,
            name: 'X',
            signalType: 'NOT_A_TYPE',
        });
        expect(res.status).toBe(400);
    });

    test('GET /rules/:id devuelve 404 si no existe', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [], rowCount: 0 });
        const res = await request(app).get(`/rules/${RULE_ID}`);
        expect(res.status).toBe(404);
    });

    test('GET /rules/:id retorna regla', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [{ id: RULE_ID, name: 'Test' }], rowCount: 1 });
        const res = await request(app).get(`/rules/${RULE_ID}`);
        expect(res.status).toBe(200);
        expect(res.body.id).toBe(RULE_ID);
    });
});
