'use strict';

require('./setup');

const request = require('supertest');
const { createApp } = require('../../src/api/app');

describe('GET /health', () => {
    const app = createApp();

    test('responde 200 con status ok', async () => {
        const res = await request(app).get('/health');
        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ok');
    });

    test('/healthz responde 200', async () => {
        const res = await request(app).get('/healthz');
        expect(res.status).toBe(200);
    });

    test('/health/ready chequea db y redis', async () => {
        const res = await request(app).get('/health/ready');
        expect(res.status).toBe(200);
        expect(res.body.ready).toBe(true);
        expect(res.body.db).toBe('up');
        expect(res.body.redis).toBe('up');
    });

    test('GET / retorna metadata', async () => {
        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.body.service).toBe('ccs-platform');
        expect(Array.isArray(res.body.endpoints)).toBe(true);
    });

    test('404 sobre ruta inexistente', async () => {
        const res = await request(app).get('/no-such-thing');
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('not_found');
    });
});
