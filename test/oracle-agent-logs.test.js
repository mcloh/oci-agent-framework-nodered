'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { buildTrace, parseQuery, save, query } = require('../lib/oracle-agent-logs');
const { errorCode } = require('../lib/agent-log');
const base = () => ({ _msgid: 'message1', agentSessionId: 'session-secret', payload: 'conteúdo privado', agentLogScope: { client: 'tim', project: 'demo' }, agentLog: [
  { id: 'e1', timestamp: '2026-01-01T00:00:00.000Z', runId: 'root', agent: { id: 'agent', name: 'Agente', password: 'segredo' }, event: 'harness', status: 'started', payload: 'segredo' },
  { id: 'e2', timestamp: '2026-01-01T00:00:01.000Z', runId: 'child', parentRunId: 'root', agent: { id: 'instance-especialista', templateId: 'especialista', name: 'Especialista' }, event: 'model', status: 'completed', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, secret: 'segredo' } },
  { id: 'e3', timestamp: '2026-01-01T00:00:02.000Z', runId: 'root', event: 'harness', status: 'completed', durationMs: 2000 }
] });

test('documento preserva árvore e métricas, sem conteúdo privado nem sessão em claro', () => {
  const doc = buildTrace(base());
  assert.equal(doc.traceId, 'root'); assert.equal(doc.events[1].parentRunId, 'root'); assert.equal(doc.events[1].agent.templateId, 'especialista'); assert.equal(doc.usage.total_tokens, 15);
  assert.equal(doc.sessionHash, crypto.createHash('sha256').update('session-secret').digest('hex'));
  assert.doesNotMatch(JSON.stringify(doc), /conteúdo privado|session-secret|segredo/);
  assert.deepEqual(doc.scope, { client: 'tim', project: 'demo' });
});

test('trace de erro preserva diagnóstico seguro e status sem incluir mensagem bruta', () => {
  const msg = base();
  msg.agentLog[2].status = 'error';
  msg.agentLog[2].code = errorCode(new Error('Ferramenta start_line_session indisponível no estado aguardando_autorizacao'));
  msg.error = { message: 'segredo de diagnóstico' };
  const doc = buildTrace(msg);
  assert.equal(doc.status, 'error');
  assert.equal(doc.events[2].code, 'STATE_TOOL_NOT_ALLOWED');
  assert.doesNotMatch(JSON.stringify(doc), /segredo|aguardando_autorizacao|start_line_session/);
  assert.equal(errorCode({ code: 'MCP_RATE_LIMITED' }), 'MCP_RATE_LIMITED');
  assert.equal(errorCode({ code: 'entrada-privada' }), 'ERROR');
  assert.equal(errorCode(new Error('Limite de iterações do agente atingido')), 'AGENT_ITERATION_LIMIT');
});

test('valida filtros, intervalo, limite e rejeita operadores arbitrários', () => {
  assert.deepEqual(parseQuery({ from: '2026-01-01', agentId: 'a', limit: 10 }), { from: '2026-01-01T00:00:00.000Z', agentId: 'a', limit: 10 });
  for (const input of [{ '$where': 'x' }, { agentId: { '$ne': '' } }, { limit: 201 }, { from: 'inválido' }, { from: '2027-01-01', to: '2026-01-01' }]) assert.throws(() => parseQuery(input));
});

test('grava JSON e consulta função usando binds; fecha a conexão', async () => {
  const calls = []; let closed = 0;
  const pool = { getConnection: async () => ({ execute: async (...args) => { calls.push(args); return args[0].startsWith('SELECT') ? { rows: [['[{"traceId":"root"}]']] } : {}; }, close: async () => { closed++; } }) };
  const driver = { DB_TYPE_JSON: 'json', STRING: 'string' };
  assert.equal((await save(pool, driver, base())).traceId, 'root');
  const docs = await query(pool, driver, { agentId: 'agent', sessionId: 'session-secret' });
  assert.equal(docs[0].traceId, 'root'); assert.equal(calls[0][1].document.type, 'json');
  assert.equal(calls[1][1].agentId, 'agent'); assert.equal(calls[1][1].sessionId, 'session-secret'); assert.equal(closed, 2);
});

test('erro de banco fecha a conexão', async () => {
  let closed = false;
  const pool = { getConnection: async () => ({ execute: async () => { throw new Error('indisponível'); }, close: async () => { closed = true; } }) };
  await assert.rejects(save(pool, { DB_TYPE_JSON: 'json' }, base())); assert.equal(closed, true);
});


test('sessão A2A usa contextId externo para filtro, sem armazená-lo em claro', () => {
  const msg = base(); msg.a2a = { contextId: 'contexto-cliente' }; msg.agentSessionId = 'identificador-interno';
  const doc = buildTrace(msg);
  assert.equal(doc.source, 'a2a');
  assert.equal(doc.sessionHash, crypto.createHash('sha256').update('contexto-cliente').digest('hex'));
  assert.doesNotMatch(JSON.stringify(doc), /contexto-cliente|identificador-interno/);
});
