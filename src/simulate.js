'use strict';

/**
 * Generador de carga: envía señales al endpoint /signals al RPS configurado
 * durante el tiempo dado. Mide latencia p50/p95/p99 y throughput real.
 *
 * Uso:
 *   SIMULATE_RPS=500 SIMULATE_DURATION_SECONDS=120 \
 *   SIMULATE_TARGET_URL=http://localhost:3000 \
 *   node src/simulate.js [vehicleId]
 *
 * Si no se entrega un vehicleId por argumento se usa el del seed (bbbb...).
 */

const http = require('node:http');
const config = require('./config');

const VEHICLE_ID = process.argv[2] || 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const TARGET = new URL(config.simulate.targetUrl);
const RPS = config.simulate.rps;
const DURATION = config.simulate.durationSeconds;
const PANIC_PROB = config.simulate.panicProbability;

const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });

const SIGNAL_TYPES = ['GPS', 'SPEED', 'HEADING', 'CARGO_TEMPERATURE', 'PLANNED_STOP'];

function randomSignal() {
    if (Math.random() < PANIC_PROB) {
        return { type: 'PANIC_BUTTON', payload: { pressed: true, source: 'mobile_app' } };
    }
    const t = SIGNAL_TYPES[Math.floor(Math.random() * SIGNAL_TYPES.length)];
    switch (t) {
        case 'GPS':              return { type: t, payload: { lat: 4.7110 + Math.random() * 0.05, lng: -74.0721 + Math.random() * 0.05 } };
        case 'SPEED':            return { type: t, payload: { kmh: Math.floor(Math.random() * 120) } };
        case 'HEADING':          return { type: t, payload: { degrees: Math.floor(Math.random() * 360) } };
        case 'CARGO_TEMPERATURE':return { type: t, payload: { celsius: 2 + Math.random() * 6 } };
        case 'PLANNED_STOP':     return { type: t, payload: { reason: 'fuel' } };
        default:                 return { type: t, payload: {} };
    }
}

const latencies = [];
let sent = 0, ok = 0, err = 0;

function sendOne() {
    const sig = randomSignal();
    const body = JSON.stringify({ vehicleId: VEHICLE_ID, ...sig });
    const t0 = process.hrtime.bigint();
    sent++;
    const req = http.request({
        host: TARGET.hostname,
        port: TARGET.port || 80,
        path: '/signals',
        method: 'POST',
        agent,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => {
        res.resume();
        res.on('end', () => {
            const ms = Number(process.hrtime.bigint() - t0) / 1e6;
            latencies.push(ms);
            if (res.statusCode === 202) ok++; else err++;
        });
    });
    req.on('error', () => { err++; });
    req.write(body);
    req.end();
}

function percentile(sorted, p) {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return sorted[idx];
}

async function main() {
    console.log(`[simulate] target=${TARGET} rps=${RPS} duration=${DURATION}s vehicle=${VEHICLE_ID}`);
    const intervalMs = 1000 / RPS;
    let elapsed = 0;
    const startedAt = Date.now();
    const tick = () => {
        const now = Date.now();
        elapsed = now - startedAt;
        sendOne();
        if (elapsed < DURATION * 1000) {
            setTimeout(tick, intervalMs);
        }
    };
    tick();

    const reportEvery = 5000;
    const reportTimer = setInterval(() => {
        const sorted = [...latencies].sort((a, b) => a - b);
        const p50 = percentile(sorted, 50).toFixed(1);
        const p95 = percentile(sorted, 95).toFixed(1);
        const p99 = percentile(sorted, 99).toFixed(1);
        console.log(
            `[simulate] elapsed=${(elapsed / 1000).toFixed(1)}s  sent=${sent}  ok=${ok}  err=${err}  ` +
            `p50=${p50}ms p95=${p95}ms p99=${p99}ms`,
        );
    }, reportEvery);

    await new Promise((r) => setTimeout(r, DURATION * 1000 + 1500));
    clearInterval(reportTimer);

    const sorted = [...latencies].sort((a, b) => a - b);
    console.log('---');
    console.log(`Total enviadas:   ${sent}`);
    console.log(`Aceptadas (202):  ${ok}`);
    console.log(`Errores:          ${err}`);
    console.log(`Throughput real:  ${(sent / (DURATION || 1)).toFixed(1)} req/s`);
    console.log(`Latencia p50:     ${percentile(sorted, 50).toFixed(1)} ms`);
    console.log(`Latencia p95:     ${percentile(sorted, 95).toFixed(1)} ms`);
    console.log(`Latencia p99:     ${percentile(sorted, 99).toFixed(1)} ms`);
    process.exit(err > 0 && ok === 0 ? 1 : 0);
}

main();
