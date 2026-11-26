'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { callRag, scope } = require('../lib/rag-service');

test('chama a API de busca com escopo e token no header', async () => {
  const payload = { ...scope({ client: 'cliente', project: 'projeto' }), text: 'pergunta', limit: 5 };
  const result = await callRag({ baseUrl: 'https://rag.example/ords/rag/v1/', apiKey: 'token', operation: 'search', payload, fetchImpl: async (url, request) => {
    assert.equal(url.href, 'https://rag.example/ords/rag/v1/search');
    assert.equal(request.headers['X-API-Key'], 'token');
    assert.equal(request.redirect, 'error');
    assert.deepEqual(JSON.parse(request.body), payload);
    return { ok: true, json: async () => ({ results: [] }) };
  } });
  assert.deepEqual(result, { results: [] });
});
test('encaminha erro HTTP sem expor corpo e exige HTTPS e escopo', async () => {
  await assert.rejects(callRag({ baseUrl: 'https://rag.example/', apiKey: 'secret', operation: 'ingest', payload: {}, fetchImpl: async () => ({ ok: false, status: 401 }) }), /HTTP 401/);
  await assert.rejects(callRag({ baseUrl: 'http://rag.example/', apiKey: 'secret', operation: 'search', payload: {} }), /HTTPS/);
  assert.throws(() => scope({ client: 'c' }), /msg.client e msg.project/);
});
