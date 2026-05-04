'use strict';

/**
 * Aplica `db/schema.sql` y `db/seed.sql` contra la base configurada.
 * Útil para entornos donde docker-entrypoint-initdb.d ya corrió pero
 * se necesita re-aplicar localmente.
 */

const fs = require('node:fs');
const path = require('node:path');
const { pool, close } = require('./pool');
const logger = require('../lib/logger');

async function main() {
    const schemaPath = path.join(__dirname, '..', '..', 'db', 'schema.sql');
    const seedPath   = path.join(__dirname, '..', '..', 'db', 'seed.sql');

    const schema = fs.readFileSync(schemaPath, 'utf8');
    const seed   = fs.readFileSync(seedPath,   'utf8');

    logger.info('applying schema...');
    await pool.query(schema);
    logger.info('applying seed...');
    await pool.query(seed);
    logger.info('done');
    await close();
}

main().catch((err) => {
    logger.fatal({ err }, 'migrate failed');
    process.exit(1);
});
