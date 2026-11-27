'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const db = require('oracledb');
const register = require('../nodes/oracle-agent-logs');

test('node grava e consulta preservando payload; encerra pool compartilhado', async () => {
  const types = {}, nodes = {}; let opened = 0, closed = 0, queries = [];
  const RED = { nodes: { registerType: (name, ctor) => { types[name] = ctor; }, getNode: id => nodes[id], createNode: (node, config) => { const events = new EventEmitter(); node.on = events.on.bind(events); node.emit = events.emit.bind(events); node.credentials = config.credentials || {}; node.status = () => {}; } } };
  register(RED); const original = db.createPool;
  db.createPool = async options => { opened++; assert.equal(options.poolMax, 2); return { getConnection: async () => ({ execute: async sql => { queries.push(sql); return sql.startsWith('SELECT') ? { rows: [['[]']] } : {}; }, close: async () => {} }), close: async () => { closed++; } }; };
  try {
    nodes.c = new types['oracle-db-config']({ user: 'AGENT_LOGS', connectString: 'alias_low', walletDir: '/wallet', credentials: { password: 'secret', walletPassword: 'secret' } });
    const writer = new types['oracle-agent-logs']({ connection: 'c', operation: 'save' });
    const reader = new types['oracle-agent-logs']({ connection: 'c', operation: 'query' });
    const msg = { payload: 'original', agentLog: [{ timestamp: '2026-01-01T00:00:00.000Z', runId: 'trace', event: 'harness', status: 'started' }] };
    let sent, error; await new Promise(resolve => writer.emit('input', msg, m => { sent = m; }, err => { error = err; resolve(); }));
    assert.equal(error, undefined); assert.equal(sent.payload, 'original'); assert.equal(sent.agentLogStore.traceId, 'trace');
    await new Promise(resolve => reader.emit('input', msg, m => { sent = m; }, err => { error = err; resolve(); }));
    assert.equal(error, undefined); assert.deepEqual(sent.agentLogStore.documents, []); assert.equal(opened, 1); assert.equal(queries.length, 2);
    await new Promise(resolve => nodes.c.emit('close', resolve)); assert.equal(closed, 1);
  } finally { db.createPool = original; }
});

test('erro ao consultar não expõe mensagem do driver ou a entrada', async () => {
  const types = {}, nodes = { c: { getPool: async () => { throw new Error('senha=confidencial'); } } };
  const RED = { nodes: { registerType: (n, c) => { types[n] = c; }, getNode: id => nodes[id], createNode: node => { node.on = (_, fn) => { node.handler = fn; }; node.status = () => {}; } } };
  register(RED); const reader = new types['oracle-agent-logs']({ connection: 'c', operation: 'query' });
  let error; await reader.handler({ payload: 'privado' }, () => assert.fail('não deve enviar'), e => { error = e; });
  assert.ok(error); assert.doesNotMatch(error.message, /confidencial|privado/);
});

test('acesso exige token, valida filtros e não expõe credenciais', () => {
  const types = {};
  const RED = { nodes: { registerType: (n, c) => { types[n] = c; }, createNode: (node, config) => { node.credentials = config.credentials; node.on = (_, handler) => { node.handler = handler; }; } } };
  register(RED);
  const token = 'a'.repeat(48), access = new types['agent-logs-access']({ credentials: { token } });
  const run = (auth, query = {}) => { let result; access.handler({ req: { headers: { authorization: auth }, query } }, m => { result = m; }, () => {}); return result; };
  let result = run('Bearer incorreto'); assert.equal(result[1].statusCode, 401); assert.doesNotMatch(JSON.stringify(result[1].payload), /incorreto|aaaa/);
  result = run('Bearer ' + token, { agentId: 'agente', limit: '10' }); assert.equal(result[0].logQuery.agentId, 'agente'); assert.equal(result[0].logQuery.limit, 10); assert.equal(result[0].headers['Cache-Control'], 'no-store');
  result = run('Bearer ' + token, { '$where': 'x' }); assert.equal(result[1].statusCode, 400);
  let posted; access.handler({ req: { method: 'POST', headers: { authorization: 'Bearer ' + token } }, payload: { sessionId: 'session', limit: 2 } }, m => { posted = m; }, () => {}); assert.deepEqual(posted[0].logQuery, { sessionId: 'session', limit: 2 });
  const unconfigured = new types['agent-logs-access']({ credentials: {} }); let denied; unconfigured.handler({ req: { headers: {}, query: {} } }, m => { denied = m; }, () => {}); assert.equal(denied[1].statusCode, 401);
});
