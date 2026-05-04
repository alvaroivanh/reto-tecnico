'use strict';

const { query } = require('../db/pool');

async function listExecutions({ status, eventId, limit = 50 } = {}) {
    const params = [];
    let where = '';
    if (status)  { params.push(status);  where += `${where ? ' AND' : ' WHERE'} ae.status = $${params.length}`; }
    if (eventId) { params.push(eventId); where += `${where ? ' AND' : ' WHERE'} ae.event_id = $${params.length}`; }
    params.push(Math.min(Math.max(limit, 1), 500));
    const sql = `
        SELECT ae.*, a.code AS action_code, a.type AS action_type
        FROM action_executions ae
        JOIN actions a ON a.id = ae.action_id
        ${where}
        ORDER BY ae.created_at DESC
        LIMIT $${params.length}
    `;
    const { rows } = await query(sql, params);
    return rows;
}

async function listActions() {
    const { rows } = await query('SELECT * FROM actions ORDER BY code');
    return rows;
}

module.exports = { listExecutions, listActions };
