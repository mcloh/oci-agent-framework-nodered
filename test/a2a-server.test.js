'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createServer } = require('../lib/a2a-server');
const { dispatch, resolve, lookup } = require('../lib/a2a-flow');

const token = 't'.repeat(32);
async function fixture(run) {
  const a2a = createServer({ name: 'Exemplo', description: 'Agente de teste', publicUrl: 'https://example.test/a2a/demo', token, run });
  const app = express(); app.use('/a2a/demo', a2a.router);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { url: `http://127.0.0.1:${server.address().port}/a2a/demo`, close: async () => { a2a.executor.close(); await new Promise(resolve => server.close(resolve)); } };
}
function request(version, method, params = {}) { return { jsonrpc: '2.0', id: 1, method, params }; }
const message03 = { message: { kind: 'message', role: 'user', messageId: 'm1', parts: [{ kind: 'text', text: 'Olá' }] }, configuration: { acceptedOutputModes: ['text/plain'], blocking: true } };
const message10 = { message: { role: 'ROLE_USER', messageId: 'm2', parts: [{ text: 'Olá' }] }, configuration: { acceptedOutputModes: ['text/plain'], blocking: true } };
async function rpc(url, version, method, params) {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': version, authorization: `Bearer ${token}` }, body: JSON.stringify(request(version, method, params)) });
  return { status: response.status, body: await response.json() };
}

test('Agent Card e JSON-RPC 0.3/1.0 interoperam pelo fluxo', async () => {
  let seen = 0;
  const server = await fixture(({ request, signal }) => dispatch({ request, signal, nodeId: 'n1', timeoutMs: 1000, send: msg => {
    seen++; assert.equal(msg.payload, 'Olá'); assert.match(lookup(msg).sessionId, /^[0-9a-f]{64}$/); msg.payload = 'Resposta'; assert.equal(resolve(msg), true);
  } }));
  try {
    for (const version of ['0.3', '1.0']) {
      const cardResponse = await fetch(server.url + '/.well-known/agent-card.json', { headers: { 'A2A-Version': version } });
      assert.equal(cardResponse.status, 200); const card = await cardResponse.json(); assert.equal(card.name, 'Exemplo');
      const result = await rpc(server.url, version, version === '0.3' ? 'message/send' : 'SendMessage', version === '0.3' ? message03 : message10);
      assert.equal(result.status, 200); assert.equal(result.body.error, undefined);
      const task = version === '0.3' ? result.body.result : result.body.result.task;
      assert.equal(task.status.state, version === '0.3' ? 'completed' : 'TASK_STATE_COMPLETED');
      const query = await rpc(server.url, version, version === '0.3' ? 'tasks/get' : 'GetTask', { id: task.id });
      assert.equal(query.body.error, undefined);
    }
    const denied = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); assert.equal(denied.status, 401);
    assert.equal(seen, 2);
  } finally { await server.close(); }
});

test('streaming 1.0 envia eventos de tarefa e resposta', async () => {
  const server = await fixture(async () => 'resposta');
  try {
    const response = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': '1.0', authorization: `Bearer ${token}` }, body: JSON.stringify(request('1.0', 'SendStreamingMessage', message10)) });
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const text = await response.text(); assert.match(text, /TASK_STATE_COMPLETED/); assert.match(text, /resposta/);
  } finally { await server.close(); }
});

test('HTTP+JSON 1.0 está disponível', async () => {
  const server = await fixture(async () => 'ok');
  try {
    const response = await fetch(server.url + '/rest/message:send', { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': '1.0', authorization: `Bearer ${token}` }, body: JSON.stringify(message10) });
    assert.equal(response.status, 200); assert.equal((await response.json()).task.status.state, 'TASK_STATE_COMPLETED');
  } finally { await server.close(); }
});

test('tarefas assíncronas podem ser canceladas', async () => {
  const server = await fixture(({ signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelada')), { once: true })));
  try {
    const started = await rpc(server.url, '1.0', 'SendMessage', { ...message10, configuration: { acceptedOutputModes: ['text/plain'], returnImmediately: true } });
    const id = started.body.result.task.id;
    const cancelled = await rpc(server.url, '1.0', 'CancelTask', { id });
    assert.equal(cancelled.body.result.status.state, 'TASK_STATE_CANCELED');
  } finally { await server.close(); }
});

test('configuração de webhook aceita apenas destinos explicitamente autorizados', async () => {
  const a2a = createServer({ name: 'Exemplo', description: 'Teste', publicUrl: 'https://example.test/a2a/demo', token, pushUrls: ['https://hooks.example/permitido'], run: async () => 'ok' });
  const app = express(); app.use('/a2a/demo', a2a.router);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/a2a/demo`;
  try {
    const started = await rpc(url, '1.0', 'SendMessage', message10);
    const taskId = started.body.result.task.id;
    const forbidden = await rpc(url, '1.0', 'CreateTaskPushNotificationConfig', { taskId, url: 'https://evil.example/' });
    assert.ok(forbidden.body.error);
    const allowed = await rpc(url, '1.0', 'CreateTaskPushNotificationConfig', { taskId, url: 'https://hooks.example/permitido' });
    assert.equal(allowed.body.result.url, 'https://hooks.example/permitido');
  } finally { a2a.executor.close(); await new Promise(resolve => server.close(resolve)); }
});

test('push permitido entrega evento sem seguir redirecionamentos', async () => {
  const webhook = 'https://hooks.example/permitido'; const sent = [];
  const original = global.fetch;
  global.fetch = async (url, options) => {
    if (String(url) === webhook) { sent.push(options); return { ok: true, status: 200 }; }
    return original(url, options);
  };
  const a2a = createServer({ name: 'Teste', description: 'Agente', publicUrl: 'https://example.test/a2a/demo', token, pushUrls: [webhook], run: async () => 'ok' });
  const app = express(); app.use('/a2a/demo', a2a.router);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const url = `http://127.0.0.1:${server.address().port}/a2a/demo`;
    const result = await rpc(url, '1.0', 'SendMessage', { ...message10, configuration: { acceptedOutputModes: ['text/plain'], taskPushNotificationConfig: { url: webhook } } });
    assert.equal(result.body.result.task.status.state, 'TASK_STATE_COMPLETED');
    for (let i = 0; i < 20 && !sent.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(sent.length); assert.equal(sent[0].redirect, 'error');
  } finally { a2a.executor.close(); await new Promise(resolve => server.close(resolve)); global.fetch = original; }
});

test('streaming A2A 0.3 mantém os eventos e o artefato compatíveis', async () => {
  const server = await fixture(async () => 'resposta');
  try {
    const response = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', 'A2A-Version': '0.3', authorization: `Bearer ${token}` }, body: JSON.stringify(request('0.3', 'message/stream', message03)) });
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const text = await response.text(); assert.match(text, /completed/); assert.match(text, /resposta/);
  } finally { await server.close(); }
});
