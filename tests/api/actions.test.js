'use strict';

require('./setup');

const request = require('supertest');
const dbMock = require('../../src/db/pool');
const { createApp } = require('../../src/api/app');

const app = createApp();

describe('GET /actions', () => {
    test('lista acciones del catálogo', async () => {
        dbMock.__state.__queryImpl = async () => ({
            rows: [
                { id: '11111111-1111-1111-1111-111111111111', code: 'NOTIFY_OWNER',     type: 'NOTIFY_OWNER' },
                { id: '22222222-2222-2222-2222-222222222222', code: 'ALERT_AUTHORITIES', type: 'ALERT_AUTHORITIES' },
            ],
            rowCount: 2,
        });
        const res = await request(app).get('/actions');
        expect(res.status).toBe(200);
        expect(res.body.count).toBe(2);
        expect(res.body.items[0].code).toBe('NOTIFY_OWNER');
    });

    test('GET /actions/executions lista con filtros', async () => {
        dbMock.__state.__queryImpl = async (sql, params) => {
            expect(sql).toMatch(/FROM action_executions/);
            return {
                rows: [{ id: 'ex1', status: 'SUCCESS', action_code: 'NOTIFY_OWNER', duration_ms: 42 }],
                rowCount: 1,
            };
        };
        const res = await request(app).get('/actions/executions?status=SUCCESS&limit=20');
        expect(res.status).toBe(200);
        expect(res.body.items[0].status).toBe('SUCCESS');
    });
});
