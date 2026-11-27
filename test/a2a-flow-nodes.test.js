'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { EventEmitter } = require('node:events');

test('A2A-in → Agent → A2A-out usa contexto de sessão A2A e retorna a resposta', async () => {
  const types = {}, instances = {}, app = express.Router();
  const model = { endpoint: 'https://model.example/chat', modelName: 'model', timeoutMs: 1000, credentials: {} };
  instances.model = model; instances.prompt = { template: 'Assistente' }; instances.guard = { blockedWords: [] }; instances.memory = { maxMessages: 20 };
  const RED = { httpNode: app, util: { getMessageProperty: (obj, key) => obj[key] }, nodes: {
    registerType: (name, ctor) => { types[name] = ctor; }, getNode: id => instances[id],
    createNode: (node, config) => { const emitter = new EventEmitter(); node.on = emitter.on.bind(emitter); node.emit = emitter.emit.bind(emitter); node.id = config.id; node.type = config.type; node.credentials = config.credentials || {}; node.status = () => {}; node.warn = () => {}; node.error = error => { throw new Error(error); }; const memory = new Map(); node.context = () => ({ get: k => memory.get(k), set: (k, v) => memory.set(k, v) }); }
  } };
  require('../nodes/agent-a2a')(RED); require('../nodes/agent-framework')(RED);
  const out = new types['a2a-out']({ id: 'out' });
  const agent = new types['ai-agent']({ id: 'agent', prompt: 'prompt', model: 'model', guardrails: 'guard', memory: 'memory', sessionMode: 'http-header' });
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => String(url).startsWith('https://model.example/') ? { ok: true, json: async () => ({ choices: [{ message: { content: 'Resposta do agente' } }] }) } : originalFetch(url, options);
  const input = new types['a2a-in']({ id: 'in', type: 'a2a-in', name: 'Demo', description: 'Agente de teste', path: '/a2a/demo', publicUrl: 'https://example.test/a2a/demo', credentials: { token: 'x'.repeat(32) } });
  input.send = msg => agent.emit('input', msg, result => out.emit('input', result, null, () => {}), err => { if (err) { msg.error = {}; out.emit('input', msg, null, () => {}); } });
  const host = express(); host.use(app); const server = await new Promise(resolve => { const s = host.listen(0, '127.0.0.1', () => resolve(s)); });
  try {
    const body = { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message: { role: 'ROLE_USER', messageId: '1', parts: [{ text: 'Olá' }] }, configuration: { returnImmediately: false, acceptedOutputModes: ['text/plain'] } } };
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/a2a/demo`, { method: 'POST', headers: { 'content-type': 'application/json', 'a2a-version': '1.0', authorization: 'Bearer ' + 'x'.repeat(32) }, body: JSON.stringify(body) });
    const json = await response.json();
    assert.equal(json.result.task.status.state, 'TASK_STATE_COMPLETED');
    assert.equal(json.result.task.artifacts[0].parts[0].text, 'Resposta do agente');
  } finally { input.emit('close', () => {}); await new Promise(resolve => server.close(resolve)); global.fetch = originalFetch; }
});
