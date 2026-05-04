'use strict';

require('./setup');

const request = require('supertest');
const dbMock = require('../../src/db/pool');
const redisMock = require('../../src/redis/client');
const { createApp } = require('../../src/api/app');

const app = createApp();
const VEHICLE_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('POST /signals', () => {
    test('acepta señal de pánico y la publica en Redis Stream', async () => {
        const res = await request(app).post('/signals').send({
            vehicleId: VEHICLE_ID,
            type: 'PANIC_BUTTON',
            payload: { pressed: true },
        });
        expect(res.status).toBe(202);
        expect(res.body.accepted).toBe(true);
        expect(res.body.streamId).toBe('1-0');
        expect(redisMock.__mocks.xadd).toHaveBeenCalledWith(
            'signals:incoming',
            '*',
            'data',
            expect.stringContaining('"type":"PANIC_BUTTON"'),
        );
    });

    test('rechaza vehicleId inválido', async () => {
        const res = await request(app).post('/signals').send({
            vehicleId: 'not-uuid',
            type: 'PANIC_BUTTON',
        });
        expect(res.status).toBe(400);
    });

    test('rechaza type fuera del enum', async () => {
        const res = await request(app).post('/signals').send({
            vehicleId: VEHICLE_ID,
            type: 'FOO',
        });
        expect(res.status).toBe(400);
    });

    test('GET /signals lista con filtros', async () => {
        dbMock.__state.__queryImpl = async () => ({
            rows: [{ id: 1, vehicle_id: VEHICLE_ID, type: 'GPS', recorded_at: new Date().toISOString() }],
            rowCount: 1,
        });
        const res = await request(app).get(`/signals?vehicleId=${VEHICLE_ID}&type=GPS&limit=10`);
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(1);
        expect(res.body.items[0].type).toBe('GPS');
    });
});
