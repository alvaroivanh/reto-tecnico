'use strict';

const path = require('path');
const express = require('express');
const swaggerUi = require('swagger-ui-express');
const YAML = require('yamljs');

const { errorHandler, notFound } = require('./middleware/errorHandler');
const logger = require('../lib/logger');

const healthRouter   = require('./routes/health');
const vehiclesRouter = require('./routes/vehicles');
const rulesRouter    = require('./routes/rules');
const signalsRouter  = require('./routes/signals');
const actionsRouter  = require('./routes/actions');

function createApp() {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '256kb' }));

    // Logging mínimo por request (no bloqueante)
    app.use((req, res, next) => {
        const start = Date.now();
        res.on('finish', () => {
            const ms = Date.now() - start;
            if (ms > 100 || res.statusCode >= 500) {
                logger.warn({ method: req.method, path: req.path, status: res.statusCode, ms }, 'request');
            } else {
                logger.debug({ method: req.method, path: req.path, status: res.statusCode, ms }, 'request');
            }
        });
        next();
    });

    app.use('/health', healthRouter);
    app.get('/healthz', (req, res) => res.json({ status: 'ok' }));

    app.use('/vehicles', vehiclesRouter);
    app.use('/rules', rulesRouter);
    app.use('/signals', signalsRouter);
    app.use('/actions', actionsRouter);

    // OpenAPI / Swagger UI
    try {
        const openapi = YAML.load(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'));
        app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));
        app.get('/openapi.yaml', (req, res) => {
            res.type('application/yaml');
            res.sendFile(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml'));
        });
    } catch (err) {
        logger.warn({ err: err.message }, 'OpenAPI spec not loaded');
    }

    app.get('/', (req, res) => res.json({
        service: 'ccs-platform',
        endpoints: ['/health', '/vehicles', '/rules', '/signals', '/actions', '/actions/executions', '/docs'],
    }));

    app.use(notFound);
    app.use(errorHandler);
    return app;
}

module.exports = { createApp };
