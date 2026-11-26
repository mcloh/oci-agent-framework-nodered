'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeA2ATool } = require('../lib/a2a-client');
const { orchestrate } = require('../lib/orchestrator');

test('Remote agent envia JSON-RPC A2A e recebe mensagem textual', async () => {
  const original = global.fetch; let called;
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body); called = body;
    assert.equal(url.href, 'https://agent.example/a2a'); assert.equal(options.headers.authorization, 'Bearer secret'); assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id: body.id, result: { kind: 'message', role: 'agent', messageId: 'result', parts: [{ kind: 'text', text: 'resultado remoto' }] } }) };
  };
  try {
    const tool = makeA2ATool({ endpoint: 'https://agent.example/a2a', toolName: 'consultar', description: 'consulta', credentials: { token: 'secret' } });
    assert.equal(await tool.invoke({ message: 'pergunta' }), 'resultado remoto');
    assert.equal(called.method, 'message/send'); assert.equal(called.params.message.parts[0].text, 'pergunta');
  } finally { global.fetch = original; }
});

test('Remote agent aceita tarefa concluída e rejeita erro e endpoint inseguro', async () => {
  assert.throws(() => makeA2ATool({ endpoint: 'http://agent.example', toolName: 'a' }), /HTTPS/);
  const original = global.fetch;
  try {
    global.fetch = async (_, options) => { const request = JSON.parse(options.body); return { ok: true, json: async () => ({ jsonrpc: '2.0', id: request.id, result: { kind: 'task', status: { state: 'completed' }, artifacts: [{ parts: [{ kind: 'text', text: 'feito' }] }] } }) }; };
    const tool = makeA2ATool({ endpoint: 'https://agent.example', toolName: 'a' });
    assert.equal(await tool.invoke({ message: 'faça' }), 'feito');
    global.fetch = async () => ({ ok: true, json: async () => ({ jsonrpc: '2.0', id: 'outro', result: {} }) });
    await assert.rejects(tool.invoke({ message: 'faça' }), /inválida/);
  } finally { global.fetch = original; }
});

test('referências legadas de gateway continuam funcionando e ciclos são rejeitados', async () => {
  const nodes = {}, RED = { nodes: { getNode: id => nodes[id] } }, node = { id: 'a', warn: () => {} };
  const child = { id: 'b', type: 'ai-agent', name: 'Especialista', agentDescription: 'Especialista local', orchestrateAgent: async (msg, state) => { assert.deepEqual(state.stack, ['a']); msg.payload = 'resposta local'; } };
  nodes.b = child; nodes.g = { type: 'a2a-gateway', agents: '["b"]' };
  const agent = { id: 'a', runAgent: async (msg, tools) => { assert.equal(tools.length, 1); assert.equal(tools[0].name, 'local_b'); assert.equal(tools[0].description, 'Especialista local'); msg.payload = await tools[0].invoke({ message: 'tarefa' }); } };
  const msg = { payload: 'entrada' };
  await orchestrate({ RED, node, config: { a2aGateways: '["g"]', a2aAgents: '["b"]' }, msg, agent });
  assert.equal(msg.payload, 'resposta local');
  nodes.g.agents = '["a"]'; nodes.a = { id: 'a', type: 'ai-agent', orchestrateAgent: async () => {} };
  await assert.rejects(orchestrate({ RED, node, config: { a2aGateways: '["g"]' }, msg, agent }), /Ciclo/);
});
