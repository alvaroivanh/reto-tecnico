'use strict';

const pino = require('pino');
const config = require('../config');

const transport = config.nodeEnv === 'production'
    ? undefined
    : { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' } };

const logger = pino({
    level: config.logLevel,
    base: { service: 'ccs' },
    transport,
});

module.exports = logger;
