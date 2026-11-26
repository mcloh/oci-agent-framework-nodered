'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { embed, search } = require('../lib/rag');

test('solicita embedding no formato compatível e valida o vetor', async () => {
  const vector = await embed({ endpoint: 'https://example.test/v1/embeddings', model: 'embed', input: 'pergunta', fetchImpl: async (_, req) => {
    assert.deepEqual(JSON.parse(req.body), { model: 'embed', input: 'pergunta' });
    return { ok: true, json: async () => ({ data: [{ embedding: [0.1, 0.2] }] }) };
  } });
  assert.deepEqual(vector, [0.1, 0.2]);
  await assert.rejects(embed({ endpoint: 'https://example.test', model: 'x', input: 'x', fetchImpl: async () => ({ ok: true, json: async () => ({ data: [{ embedding: [] }] }) }) }), /inválido/);
});
test('pgvector parametriza vetor e tenant e rejeita identificadores inseguros', async () => {
  const connection = { query: async (sql, params) => { assert.match(sql, /tenant_id = \$2/); assert.deepEqual(params, ['[1,2]', 'tenant', 3]); return { rows: [{ id: 1 }] }; } };
  assert.deepEqual(await search({ driver: 'pgvector', connection, table: 'public.docs', vector: [1, 2], limit: 3, tenant: 'tenant' }), [{ id: 1 }]);
  await assert.rejects(search({ driver: 'pgvector', connection, table: 'docs; DROP TABLE docs', vector: [1], limit: 1, tenant: 'x' }), /inválido/);
});
test('Oracle usa binds e normaliza resultado', async () => {
  const connection = { execute: async (sql, binds) => { assert.match(sql, /tenant_id = :tenant/); assert.equal(binds.tenant, 'tenant'); return { rows: [[1, 'texto', '{}', 0.2]] }; } };
  assert.deepEqual(await search({ driver: 'oracle', connection, table: 'docs', vector: [1], limit: 5, tenant: 'tenant' }), [{ id: 1, content: 'texto', metadata: '{}', distance: 0.2 }]);
});
