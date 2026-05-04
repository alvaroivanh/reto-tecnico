'use strict';

const logger = require('../../lib/logger');

function notFound(req, res) {
    res.status(404).json({ error: 'not_found', path: req.path });
}

function asyncHandler(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
    const status = err.status || err.statusCode || 500;
    const body = { error: err.code || err.name || 'internal_error', message: err.message };
    if (err.details) body.details = err.details;
    if (status >= 500) {
        logger.error({ err, path: req.path }, 'request failed');
    } else {
        logger.warn({ err: err.message, status, path: req.path }, 'request rejected');
    }
    res.status(status).json(body);
}

module.exports = { notFound, errorHandler, asyncHandler };
