'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const register = require('../nodes/agent-framework');

test('Agent unificado coordena sessão, RAG e execução do modelo', async () => {
  const types = {}, nodes = {}, events = [];
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: {
    registerType: (name, fn) => { types[name] = fn; },
    createNode: node => { node.on = (_, handler) => { node.handler = handler; }; node.warn = () => {}; node.context = () => ({ get: () => [], set: () => {} }); },
    getNode: id => nodes[id]
  } };
  register(RED);
  nodes.prompt = { template: 'Você é um assistente.' };
  nodes.model = { endpoint: 'https://model.example/chat', modelName: 'modelo', timeoutMs: 1000 };
  nodes.guards = { blockedWords: [], piiInput: false, piiOutput: false, moderationInput: false, moderationOutput: false, injectionInput: false };
  nodes.rag = { type: 'agent-rag-search', runRag: async msg => { events.push('rag'); msg.rag = { documents: [{ content: 'contexto de teste' }] }; } };
  const agent = new types['ai-agent']({ prompt: 'prompt', model: 'model', guardrails: 'guards', rag: 'rag', servers: '[]', sessionMode: 'http-header' });
  const originalFetch = global.fetch;
  global.fetch = async (url, request) => { events.push('model'); const body = JSON.parse(request.body); assert.match(body.messages[1].content, /contexto de teste/); return { ok: true, json: async () => ({ choices: [{ message: { content: 'resposta' } }] }) }; };
  try {
    const msg = { payload: 'pergunta', req: { headers: { 'x-session-id': 'a'.repeat(32) } }, res: {} }; let sent, error;
    await agent.handler(msg, value => { sent = value; }, err => { error = err; });
    assert.equal(error, undefined); assert.equal(sent.payload, 'resposta'); assert.equal(sent.agentSessionId, 'a'.repeat(32)); assert.deepEqual(events, ['rag', 'model']);
    events.length = 0; const invalid = { payload: 'pergunta', req: { headers: {} }, res: {} };
    await agent.handler(invalid, () => assert.fail('não deve enviar'), err => { error = err; });
    assert.equal(invalid.statusCode, 400); assert.match(error.message, /sessão inválido/); assert.deepEqual(events, []);
  } finally { global.fetch = originalFetch; }
});

test('Agent unificado delega a outro Agent local e integra a resposta', async () => {
  const types = {}, nodes = {}, calls = [];
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: {
    registerType: (name, fn) => { types[name] = fn; },
    createNode: (node, config) => { node.id = config.id; node.type = config.type; node.on = (_, handler) => { node.handler = handler; }; node.warn = () => {}; node.context = () => ({ get: () => [], set: () => {} }); },
    getNode: id => nodes[id]
  } };
  register(RED);
  nodes.prompt = { template: 'Responda à tarefa.' };
  nodes.parentModel = { endpoint: 'https://parent.example/chat', modelName: 'parent', timeoutMs: 2000 };
  nodes.childModel = { endpoint: 'https://child.example/chat', modelName: 'child', timeoutMs: 2000 };
  nodes.guards = { blockedWords: [], piiInput: false, piiOutput: false, moderationInput: false, moderationOutput: false, injectionInput: false };
  nodes.child = new types['ai-agent']({ id: 'child', type: 'ai-agent', prompt: 'prompt', model: 'childModel', guardrails: 'guards', agentDescription: 'Especialista' });
  const parent = new types['ai-agent']({ id: 'parent', type: 'ai-agent', prompt: 'prompt', model: 'parentModel', guardrails: 'guards', a2aAgents: '["child"]' });
  const original = global.fetch;
  global.fetch = async (url, request) => {
    const body = JSON.parse(request.body); calls.push(body.model);
    if (body.model === 'child') return { ok: true, json: async () => ({ choices: [{ message: { content: 'Resposta especializada' } }] }) };
    if (!body.messages.some(m => m.role === 'tool')) {
      assert.equal(body.tools[0].function.name, 'local_child');
      return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call1', type: 'function', function: { name: 'local_child', arguments: '{"message":"Tarefa"}' } }] } }] }) };
    }
    assert.equal(body.messages.at(-1).content, 'Resposta especializada');
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Resposta final' } }] }) };
  };
  try {
    let result, error;
    await parent.handler({ payload: 'Pergunta' }, msg => { result = msg; }, err => { error = err; });
    assert.equal(error, undefined); assert.equal(result.payload, 'Resposta final'); assert.deepEqual(calls, ['parent', 'child', 'parent']);
  } finally { global.fetch = original; }
});

test('Agent usa Remote agent referenciado por gateway A2A', async () => {
  const types = {}, nodes = {}, calls = [];
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: {
    registerType: (name, fn) => { types[name] = fn; },
    createNode: (node, config) => { node.id = config.id; node.type = config.type; node.on = (_, handler) => { node.handler = handler; }; node.warn = () => {}; node.context = () => ({ get: () => [], set: () => {} }); },
    getNode: id => nodes[id]
  } };
  register(RED);
  nodes.prompt = { template: 'Responda.' }; nodes.model = { endpoint: 'https://model.example/chat', modelName: 'model', timeoutMs: 2000 };
  nodes.guards = { blockedWords: [], piiInput: false, piiOutput: false, moderationInput: false, moderationOutput: false, injectionInput: false };
  nodes.remote = { id: 'remote', type: 'remote-agent', endpoint: 'https://remote.example/a2a', toolName: 'remote_consulta', description: 'Especialista remoto' };
  nodes.gateway = { id: 'gateway', type: 'a2a-gateway', agents: '["remote"]' };
  const agent = new types['ai-agent']({ id: 'parent', type: 'ai-agent', prompt: 'prompt', model: 'model', guardrails: 'guards', a2aGateways: '["gateway"]' });
  const original = global.fetch;
  global.fetch = async (url, request) => {
    const body = JSON.parse(request.body);
    if (url.hostname === 'remote.example') { calls.push('remote'); assert.equal(body.method, 'message/send'); return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result: { kind: 'message', parts: [{ kind: 'text', text: 'Resposta remota' }] } }) }; }
    calls.push('model');
    if (!body.messages.some(m => m.role === 'tool')) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call1', type: 'function', function: { name: 'remote_consulta', arguments: '{"message":"Tarefa"}' } }] } }] }) };
    assert.equal(body.messages.at(-1).content, 'Resposta remota');
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Resposta final' } }] }) };
  };
  try {
    let result, error; await agent.handler({ payload: 'Pergunta' }, msg => { result = msg; }, err => { error = err; });
    assert.equal(error, undefined); assert.equal(result.payload, 'Resposta final'); assert.deepEqual(calls, ['model', 'remote', 'model']);
  } finally { global.fetch = original; }
});
