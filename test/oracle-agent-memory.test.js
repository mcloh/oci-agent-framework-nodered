'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const memory = require('../lib/oracle-agent-memory');

test('memória Oracle lê histórico e protege identificador da sessão', async () => {
  let binds, closed = false;
  const pool = { getConnection: async () => ({ execute: async (sql, values) => { binds = values; return { rows: [['[{"role":"user","content":"olá"}]', 3]] }; }, close: async () => { closed = true; } }) };
  assert.deepEqual(await memory.load(pool, 'agent1', 'sessão'), { history: [{ role: 'user', content: 'olá' }], revision: 3 });
  assert.equal(binds.sessionHash, memory.sessionHash('sessão')); assert.notEqual(binds.sessionHash, 'sessão'); assert.ok(closed);
});

test('memória Oracle detecta conflito de revisão e não sobrescreve', async () => {
  let closed = false;
  const pool = { getConnection: async () => ({ execute: async () => ({ rowsAffected: 0 }), close: async () => { closed = true; } }) };
  await assert.rejects(memory.save(pool, 'agent1', 'sessão', [], 2), /outra execução/); assert.ok(closed);
});

test('memória Oracle rejeita conteúdo inválido', async () => {
  const pool = { getConnection: async () => ({ execute: async () => ({ rows: [['[{"role":"system","content":"x"}]', 1]] }), close: async () => {} }) };
  await assert.rejects(memory.load(pool, 'agent', 'sessão'), /inválido/);
});
