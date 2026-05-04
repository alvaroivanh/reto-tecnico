'use strict';

require('./setup');

const request = require('supertest');
const dbMock = require('../../src/db/pool');
const { createApp } = require('../../src/api/app');

const app = createApp();

const OWNER_ID   = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const VEHICLE_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('POST /vehicles', () => {
    test('crea vehículo con owner existente', async () => {
        const log = [];
        dbMock.__state.__queryImpl = async (sql, params) => {
            log.push({ sql: sql.replace(/\s+/g, ' ').trim().slice(0, 60), params });
            if (/INSERT INTO owners/.test(sql)) return { rows: [{ id: OWNER_ID }], rowCount: 1 };
            if (/INSERT INTO vehicles/.test(sql)) {
                return { rows: [{ id: VEHICLE_ID, owner_id: OWNER_ID, plate: params[1], type: params[2] }], rowCount: 1 };
            }
            if (/INSERT INTO vehicle_devices/.test(sql)) return { rows: [], rowCount: 1 };
            return { rows: [], rowCount: 0 };
        };

        const res = await request(app).post('/vehicles').send({
            owner: { name: 'Test', email: 't@x.co', phone: '+57' },
            plate: 'XYZ-001',
            type: 'TRUCK',
            device: { deviceUid: 'CCS-DEV-XYZ' },
        });
        expect(res.status).toBe(201);
        expect(res.body.id).toBe(VEHICLE_ID);
        expect(log.some((q) => q.sql.startsWith('INSERT INTO vehicles'))).toBe(true);
    });

    test('rechaza body inválido', async () => {
        const res = await request(app).post('/vehicles').send({ plate: 'X' });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('validation_failed');
    });

    test('GET /vehicles/:id devuelve 404 cuando no existe', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [], rowCount: 0 });
        const res = await request(app).get(`/vehicles/${VEHICLE_ID}`);
        expect(res.status).toBe(404);
    });

    test('GET /vehicles/:id devuelve el vehículo', async () => {
        dbMock.__state.__queryImpl = async () => ({ rows: [{ id: VEHICLE_ID, plate: 'ABC123' }], rowCount: 1 });
        const res = await request(app).get(`/vehicles/${VEHICLE_ID}`);
        expect(res.status).toBe(200);
        expect(res.body.plate).toBe('ABC123');
    });

    test('GET /vehicles/:id/events lista eventos', async () => {
        dbMock.__state.__queryImpl = async () => ({
            rows: [{ id: 'ev1', vehicle_id: VEHICLE_ID, severity: 'CRITICAL', rule_name: 'Pánico' }],
            rowCount: 1,
        });
        const res = await request(app).get(`/vehicles/${VEHICLE_ID}/events`);
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(1);
        expect(res.body.items[0].rule_name).toBe('Pánico');
    });
});
