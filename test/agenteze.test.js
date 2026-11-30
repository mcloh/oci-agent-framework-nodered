'use strict';
// Conformidade com o contrato Console ↔ runtime v1 (Agenteze) e integração do token de execução.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Ajv = require('ajv');
const { buildManifest, canonical } = require('../scripts/agenteze-manifest');
const { buildTrace } = require('../lib/oracle-agent-logs');
const { executionContext, executionToken, sendTrace, PolicyRejection } = require('../lib/agenteze');
const { normalizeMcpError } = require('../lib/mcp-client');
const { callRag } = require('../lib/rag-service');
const { execute } = require('../lib/agent');

const DIR = path.join(__dirname, '..', 'contract', 'agenteze-v1');
const load = name => JSON.parse(fs.readFileSync(path.join(DIR, 'fixtures', name), 'utf8'));
const schema = name => JSON.parse(fs.readFileSync(path.join(DIR, name + '.schema.json'), 'utf8'));
const compiled = new Map();
const ajv = { compile: s => { if (!compiled.has(s.$id)) { const a = new Ajv({ allErrors: true, strict: false });
  a.addFormat('date-time', { type: 'string', validate: v => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) });
  compiled.set(s.$id, a.compile(s)); } return compiled.get(s.$id); } };

test('cópia do contrato confere com CHECKSUMS e com o schema de logs do framework', () => {
  for (const line of fs.readFileSync(path.join(DIR, 'CHECKSUMS'), 'utf8').trim().split('\n')) {
    const [digest, name] = line.split(/\s+/);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, name))).digest('hex'), digest, name);
  }
  assert.deepEqual(schema('trace'), require('../schemas/agent-logs.schema.json'));
});

test('fixtures de trace e buildTrace seguem o contrato', () => {
  const validate = ajv.compile(schema('trace'));
  assert.ok(validate(load('trace-valid.json')));
  for (let i = 1; i <= 4; i++) assert.equal(validate(load(`trace-invalid-${i}.json`)), false, `trace-invalid-${i}`);
  const msg = { _msgid: 'm', agentLog: [
    { id: 'e1', timestamp: '2026-11-30T12:00:00.000Z', runId: 'r', agent: { id: 'a' }, event: 'harness', status: 'started' },
    { id: 'e2', timestamp: '2026-11-30T12:00:01.000Z', runId: 'r', event: 'model', status: 'completed', model: 'm1', usage: { total_tokens: 2 } },
    { id: 'e3', timestamp: '2026-11-30T12:00:02.000Z', runId: 'r', event: 'harness', status: 'completed' }] };
  assert.ok(validate(buildTrace(msg)));
  const request = ajv.compile(schema('execution-request'));
  assert.ok(request(load('execution-request-valid.json')));
  assert.equal(request(load('execution-request-invalid.json')), false);
});

test('manifesto reproduz o hash da fixture da Console', () => {
  const expected = load('manifest-expected.json');
  const { document, hash } = buildManifest(load('flows-mini.json'), expected.agent);
  assert.equal(hash, expected.hash);
  assert.deepEqual(document.nodes.map(n => n.id), expected.nodes);
  assert.ok(ajv.compile(schema('manifest'))(document));
  assert.equal(canonical({ b: 4.0, a: 0.2, c: 'ã', 10: 1, 2: 2 }).toString(), '{"10":1,"2":2,"a":0.2,"b":4,"c":"ã"}');
  for (const bad of [{ a: 1e-9 }, { a: 1e20 }, { a: '😀' }]) assert.throws(() => canonical(bad));
});

function fakeConsole(responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    const [status, body] = responses.shift();
    return { ok: status < 300, status, json: async () => body };
  };
  return { calls, fetchImpl };
}
const project = { id: 'p1', consoleUrl: 'https://console.test', credentials: { token: 'c'.repeat(43) } };

test('token de execução: corpo do contrato, cache por execução e recusa da Console', async () => {
  const future = new Date(Date.now() + 300000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const issued = { token: 't'.repeat(64), audience: 'mcp:telco', endpoint: 'https://console.test/mcp/v1/telco', expires_at: future, max_calls: 20 };
  const { calls, fetchImpl } = fakeConsole([[201, issued], [403, { error: 'x' }]]);
  const execution = executionContext({ runId: 'run-1', agentKey: 'a1' });
  assert.deepEqual(await executionToken(project, execution, { audience: 'mcp:telco', node: 'inst-a1' }, { fetchImpl }), issued);
  assert.deepEqual(await executionToken(project, execution, { audience: 'mcp:telco' }, { fetchImpl }), issued);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://console.test/api/runtime/v1/executions');
  assert.equal(calls[0].init.headers.authorization, 'Bearer ' + 'c'.repeat(43));
  assert.ok(ajv.compile(schema('execution-request'))(calls[0].body));
  assert.ok(ajv.compile(schema('execution-response'))(issued));
  await assert.rejects(executionToken(project, execution, { audience: 'mcp:outro' }, { fetchImpl }), err => err.code === 'AGENTEZE_DENIED');
  await assert.rejects(executionToken({ ...project, consoleUrl: 'http://console.test' }, executionContext({ runId: 'r' }), { audience: 'mcp:x' }), /https/);
});

test('trace é enviado com a credencial do runtime', async () => {
  const { calls, fetchImpl } = fakeConsole([[202, { trace: 't' }]]);
  await sendTrace(project, load('trace-valid.json'), { fetchImpl });
  assert.equal(calls[0].url, 'https://console.test/api/runtime/v1/traces');
});

test('RAG pela Console usa Bearer de execução, nunca a X-API-Key', async () => {
  let headers;
  await callRag({ baseUrl: 'https://console.test/rag/v1/kb', bearer: 'tok', operation: 'search', payload: {},
    fetchImpl: async (url, init) => { headers = init.headers; assert.equal(String(url), 'https://console.test/rag/v1/kb/search'); return { ok: true, json: async () => ({ results: [] }) }; } });
  assert.equal(headers.authorization, 'Bearer tok');
  assert.equal(headers['X-API-Key'], undefined);
});

test('negação de política vira recusa devolvida ao modelo, sem executar a ferramenta', async () => {
  const rejection = normalizeMcpError({ code: -32003, data: { reason: 'tool_not_allowed' } });
  assert.ok(rejection instanceof PolicyRejection);
  assert.equal(normalizeMcpError({ code: -32003, data: { reason: '<script>' } }).reason, 'policy_denied');
  let calls = 0; const events = [];
  const result = await execute({ input: 'Recarregue tudo', variables: { msg: {} }, prompt: { template: 'x' }, guardrails: { blockedWords: [] },
    model: { endpoint: 'https://example.test/v1/chat/completions', name: 'm', timeoutMs: 1000 },
    tools: [{ name: 'recharge', description: 'r', parameters: { type: 'object' }, invoke: async () => { throw rejection; } }],
    trace: (event, status, details) => events.push({ event, status, ...details }),
    fetchImpl: async (url, request) => {
      calls++;
      if (calls === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'recharge', arguments: '{}' } }] } }] }) };
      const tool = JSON.parse(request.body).messages.find(m => m.role === 'tool');
      assert.equal(JSON.parse(tool.content).error, 'policy_denied');
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'Não posso fazer isso.' } }] }) };
    } });
  assert.equal(result.output, 'Não posso fazer isso.');
  assert.ok(events.some(e => e.event === 'tool.invoke' && e.status === 'rejected' && e.reason === 'policy_denied'));
  assert.ok(events.some(e => e.event === 'model' && e.status === 'completed' && e.model === 'm'));
});
