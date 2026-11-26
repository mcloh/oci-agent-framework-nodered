'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const register = require('../nodes/agent-rag');

test('nodes enviam os contratos de ingestão e busca e preservam o payload', async () => {
  const types = {};
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: { registerType: (name, fn) => { types[name] = fn; }, createNode: node => { node.on = (_, handler) => { node.handler = handler; }; }, getNode: () => ({ baseUrl: 'https://rag.example/v1/', credentials: { apiKey: 'key' }, timeoutMs: 1000 }) } };
  register(RED);
  const originalFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, options) => { seen.push({ url: url.href, body: JSON.parse(options.body) }); return { ok: true, json: async () => url.pathname.endsWith('/ingest') ? { document_id: 1, chunks: 2 } : { results: [{ content: 'trecho' }] } }; };
  try {
    for (const [type, msg] of [['agent-rag-ingest', { client: 'c', project: 'p', source: 'doc', payload: 'texto' }], ['agent-rag-search', { client: 'c', project: 'p', payload: 'consulta' }]]) {
      const node = new types[type]({ rag: 'config', limit: 5 });
      let sent; let failure;
      await node.handler(msg, value => { sent = value; }, err => { failure = err; });
      assert.equal(failure, undefined); assert.equal(sent.payload, msg.payload); assert.ok(sent.rag);
    }
    assert.deepEqual(seen[0].body, { client: 'c', project: 'p', source: 'doc', title: null, content: 'texto' });
    assert.deepEqual(seen[1].body, { client: 'c', project: 'p', text: 'consulta', limit: 5 });
    const configured = new types['agent-rag-search']({ rag: 'config', client: 'empresa', clientType: 'str', project: 'scope.project', projectType: 'msg', text: 'question', textType: 'msg', limit: 'options.limit', limitType: 'msg' });
    assert.equal(new types['agent-rag-search']({ description: 'Ofertas TIM Pré' }).description, 'Ofertas TIM Pré');
    let output; let failure;
    await configured.handler({ scope: { project: 'projeto' }, question: 'busca', options: { limit: 3 } }, msg => { output = msg; }, err => { failure = err; });
    assert.equal(failure, undefined); assert.ok(output.rag);
    assert.deepEqual(seen[2].body, { client: 'empresa', project: 'projeto', text: 'busca', limit: 3 });
    const ingest = new types['agent-rag-ingest']({ rag: 'config', client: 'empresa', clientType: 'str', project: 'fixo', projectType: 'str', source: 'origem', sourceType: 'str', title: 'Título', titleType: 'str', text: 'body.text', textType: 'msg' });
    await ingest.handler({ body: { text: 'conteúdo' } }, () => {}, err => { failure = err; });
    assert.equal(failure, undefined);
    assert.deepEqual(seen[3].body, { client: 'empresa', project: 'fixo', source: 'origem', title: 'Título', content: 'conteúdo' });
  } finally { global.fetch = originalFetch; }
});
