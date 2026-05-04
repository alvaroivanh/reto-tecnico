'use strict';

/**
 * Mock global de la capa de persistencia para tests de API.
 * Cada test sobrescribe `__queryImpl` con la query falsa que necesite.
 */

jest.mock('../../src/db/pool', () => {
    const state = { __queryImpl: async () => ({ rows: [], rowCount: 0 }) };
    return {
        __state: state,
        pool: {
            query: (...a) => state.__queryImpl(...a),
            connect: async () => ({
                query: (...a) => state.__queryImpl(...a),
                release: () => {},
            }),
            end: async () => {},
            on: () => {},
        },
        query: (...a) => state.__queryImpl(...a),
        withTransaction: async (fn) => fn({
            query: (...a) => state.__queryImpl(...a),
        }),
        close: async () => {},
    };
});

jest.mock('../../src/redis/client', () => {
    const get = jest.fn(async () => null);
    const set = jest.fn(async () => 'OK');
    const del = jest.fn(async () => 1);
    const ping = jest.fn(async () => 'PONG');
    const xadd = jest.fn(async () => '1-0');
    const xreadgroup = jest.fn(async () => null);
    const xack = jest.fn(async () => 1);
    const xpending = jest.fn(async () => [[ '1-0', 'consumer', 1, 1 ]]);
    const xgroup = jest.fn(async () => 'OK');
    const scan = jest.fn(async () => ['0', []]);
    const quit = jest.fn(async () => 'OK');
    const client = { get, set, del, ping, xadd, xreadgroup, xack, xpending, xgroup, scan, quit };
    return {
        redis: client,
        streamClient: client,
        ensureConsumerGroup: async () => {},
        publishSignal: async (stream, payload) => {
            xadd(stream, '*', 'data', JSON.stringify(payload));
            return '1-0';
        },
        close: async () => {},
        __mocks: { get, set, del, xadd },
    };
});
