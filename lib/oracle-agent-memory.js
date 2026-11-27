'use strict';

const crypto = require('node:crypto');

function sessionHash(session) { return crypto.createHash('sha256').update(session).digest('hex'); }

async function load(pool, agentId, session) {
  const connection = await pool.getConnection();
  try {
    const result = await connection.execute(
      'SELECT JSON_SERIALIZE(history RETURNING CLOB) AS HISTORY_TEXT, revision FROM agent_sessions WHERE agent_id = :agentId AND session_hash = :sessionHash',
      { agentId, sessionHash: sessionHash(session) }, { fetchInfo: { HISTORY_TEXT: { type: require('oracledb').STRING } } });
    if (!result.rows.length) return { history: [], revision: 0 };
    let value = result.rows[0][0];
    if (value && typeof value.getData === 'function') value = await value.getData();
    const history = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(history) || history.some(m => !m || !['user', 'assistant'].includes(m.role) || typeof m.content !== 'string')) throw new Error('Histórico persistente inválido');
    return { history, revision: result.rows[0][1] };
  } finally { await connection.close(); }
}

async function save(pool, agentId, session, history, revision) {
  const connection = await pool.getConnection();
  const binds = { agentId, sessionHash: sessionHash(session), history: JSON.stringify(history) };
  try {
    let result;
    if (revision === 0) {
      try { result = await connection.execute('INSERT INTO agent_sessions (agent_id, session_hash, history, revision) VALUES (:agentId, :sessionHash, JSON(:history), 1)', binds, { autoCommit: true }); }
      catch (error) { if (error.code === 'ORA-00001' || error.errorNum === 1) throw new Error('Sessão alterada por outra execução'); throw error; }
    } else {
      result = await connection.execute('UPDATE agent_sessions SET history = JSON(:history), revision = revision + 1, updated_at = SYSTIMESTAMP WHERE agent_id = :agentId AND session_hash = :sessionHash AND revision = :revision', { ...binds, revision }, { autoCommit: true });
      if (result.rowsAffected !== 1) throw new Error('Sessão alterada por outra execução');
    }
  } finally { await connection.close(); }
}
module.exports = { load, save, sessionHash };
