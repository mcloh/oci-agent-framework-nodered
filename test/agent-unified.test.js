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
    assert.ok(result.agentLog.some(e => e.event === 'harness' && typeof e.parentRunId === 'string'));
    assert.ok(result.agentLog.some(e => e.event === 'tool.invoke' && e.status === 'completed'));
  } finally { global.fetch = original; }
});

test('Agent usa Remote agent selecionado diretamente', async () => {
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
  const agent = new types['ai-agent']({ id: 'parent', type: 'ai-agent', prompt: 'prompt', model: 'model', guardrails: 'guards', a2aAgents: '["remote"]' });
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

test('erros internos não devolvem entrada nem HTTP 200 ao Catch', async () => {
  const types = {}, RED = { nodes: {
    registerType: (name, fn) => { types[name] = fn; },
    createNode: node => { node.on = (_, handler) => { node.handler = handler; }; node.warn = () => {}; },
    getNode: id => ({ guards: { blockedWords: [] }, model: { endpoint: 'https://example.test/', modelName: 'model' } })[id]
  } };
  register(RED);
  const agent = new types['ai-agent']({ guardrails: 'guards', model: 'model', servers: '["ausente"]' });
  const msg = { payload: 'conteúdo confidencial', req: {}, res: {} }; let error;
  await agent.handler(msg, () => assert.fail('não deve enviar'), err => { error = err; });
  assert.ok(error); assert.equal(msg.statusCode, 500); assert.deepEqual(msg.payload, { error: 'agent_error' });
});

test('msg.agentLog registra decisões sem expor payload nem argumentos', async () => {
  const types = {}, nodes = {};
  const RED = { nodes: { registerType: (name, fn) => { types[name] = fn; }, createNode: node => { node.id = 'agent'; node.name = 'Teste'; node.on = (_, fn) => { node.handler = fn; }; node.warn = () => {}; node.context = () => ({ get: () => [], set: () => {} }); }, getNode: id => nodes[id] } };
  register(RED); nodes.prompt = { template: 'Assistente' }; nodes.model = { endpoint: 'https://model.example/chat', modelName: 'model', timeoutMs: 1000 }; nodes.guards = { blockedWords: [] };
  const agent = new types['ai-agent']({ prompt: 'prompt', model: 'model', guardrails: 'guards' });
  const original = global.fetch; global.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'resposta privada' } }], usage: { total_tokens: 12, extra: 'segredo' } }) });
  try {
    let result; await agent.handler({ payload: 'entrada privada' }, msg => { result = msg; }, err => { if (err) throw err; });
    assert.ok(result.agentLog.some(e => e.event === 'guardrails.input' && e.status === 'passed'));
    assert.ok(result.agentLog.some(e => e.event === 'model.decision' && e.status === 'final'));
    assert.ok(result.agentLog.some(e => e.event === 'harness' && e.status === 'completed'));
    assert.doesNotMatch(JSON.stringify(result.agentLog), /entrada privada|resposta privada|segredo/);
    assert.ok(result.agentLog.every(e => typeof e.runId === 'string' && typeof e.timestamp === 'string'));
  } finally { global.fetch = original; }
});

test('limitação MCP retorna HTTP 429 sem vazar detalhes', async () => {
  const types={};const RED={nodes:{registerType:(name,fn)=>{types[name]=fn},createNode:node=>{node.on=(_,fn)=>{node.handler=fn};node.warn=()=>{}},getNode:()=>undefined}};
  register(RED);const agent=new types['ai-agent']({});agent.orchestrateAgent=async()=>{const e=new Error('servidor privado retornou dados');e.code='MCP_RATE_LIMITED';throw e};
  const msg={payload:'entrada',req:{},res:{}};let err;
  await agent.handler(msg,()=>assert.fail('não deve enviar'),e=>{err=e});
  assert.ok(err);assert.equal(msg.statusCode,429);assert.deepEqual(msg.payload,{error:'mcp_rate_limited'});
});
