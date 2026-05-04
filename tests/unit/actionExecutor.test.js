'use strict';

const { executeAction, handlers } = require('../../src/services/actionExecutor');

describe('actionExecutor', () => {
    test('NOTIFY_OWNER retorna ok=true', async () => {
        const out = await executeAction(
            { type: 'NOTIFY_OWNER', code: 'NOTIFY_OWNER', config: {}, params: {} },
            { ruleId: 'rule-1', ownerId: 'owner-1', eventId: 'ev-1' },
        );
        expect(out.ok).toBe(true);
        expect(out.response.delivered).toBe(true);
        expect(out.response.owner).toBe('owner-1');
    });

    test('ALERT_AUTHORITIES propaga la agencia', async () => {
        const out = await executeAction(
            { type: 'ALERT_AUTHORITIES', code: 'ALERT_AUTHORITIES', params: { agency: 'Bomberos' }, config: {} },
            { eventId: 'ev-9' },
        );
        expect(out.ok).toBe(true);
        expect(out.response.agency).toBe('Bomberos');
    });

    test('CALL_EMERGENCY usa phone configurado', async () => {
        const out = await executeAction(
            { type: 'CALL_EMERGENCY', config: { phone: '911' }, params: {} },
            {},
        );
        expect(out.ok).toBe(true);
        expect(out.response.phone).toBe('911');
    });

    test('SEND_SMS y SEND_EMAIL responden ok', async () => {
        const sms = await executeAction({ type: 'SEND_SMS', config: {}, params: { message: 'hola' } }, { ownerPhone: '+57' });
        const email = await executeAction({ type: 'SEND_EMAIL', config: {}, params: {} }, { ownerEmail: 'a@b.c' });
        expect(sms.ok).toBe(true);
        expect(email.ok).toBe(true);
    });

    test('WEBHOOK retorna URL configurada', async () => {
        const out = await executeAction({ type: 'WEBHOOK', config: { url: 'https://x' }, params: {} }, {});
        expect(out.ok).toBe(true);
        expect(out.response.status).toBe(200);
    });

    test('tipo desconocido retorna ok=false', async () => {
        const out = await executeAction({ type: 'UNKNOWN', config: {}, params: {} }, {});
        expect(out.ok).toBe(false);
        expect(out.error).toMatch(/unsupported/);
    });

    test('handler que lanza excepción es capturado', async () => {
        const original = handlers.NOTIFY_OWNER;
        handlers.NOTIFY_OWNER = async () => { throw new Error('boom'); };
        const out = await executeAction({ type: 'NOTIFY_OWNER', config: {}, params: {} }, {});
        expect(out.ok).toBe(false);
        expect(out.error).toBe('boom');
        handlers.NOTIFY_OWNER = original;
    });
});
