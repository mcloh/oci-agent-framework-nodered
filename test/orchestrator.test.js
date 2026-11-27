'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('orquestra RAG, MCP e agente e fecha a sessão antes de concluir', async () => {
  const clientPath = require.resolve('../lib/mcp-client');
  const original = require(clientPath).connectMcp;
  const steps = [];
  require.cache[clientPath].exports.connectMcp = async () => ({ tools: [{ name: 'tool' }], close: async () => steps.push('close') });
  delete require.cache[require.resolve('../lib/orchestrator')];
  const { orchestrate } = require('../lib/orchestrator');
  const nodes = {
    rag: { type: 'agent-rag-search', runRag: async msg => { steps.push('rag'); msg.rag = { documents: [{ content: 'fonte' }] }; } },
    mcp: { type: 'mcp-server' }
  };
  const RED = { nodes: { getNode: id => nodes[id] } };
  const agent = { id: 'agent', runAgent: async (msg, tools, context) => { steps.push('agent'); assert.equal(tools[0].name, 'tool'); assert.equal(JSON.parse(context)[0].content, 'fonte'); msg.payload = 'resposta'; } };
  try {
    const msg = { payload: 'pergunta' };
    const result = await orchestrate({ RED, node: { id: 'agent', warn: () => {} }, config: { rag: 'rag', servers: '["mcp"]' }, msg, agent });
    assert.equal(result.payload, 'resposta'); assert.deepEqual(steps, ['rag', 'agent', 'close']);
  } finally { require.cache[clientPath].exports.connectMcp = original; }
});

test('MCP exige endpoint seguro e lista explícita de ferramentas', async () => {
  const { connectMcp } = require('../lib/mcp-client');
  await assert.rejects(connectMcp({ endpoint: 'http://example.test/mcp', allowedTools: 'test' }), /HTTPS/);
  await assert.rejects(connectMcp({ endpoint: 'https://example.test/mcp', allowedTools: '' }), /explícita/);
});

test('orquestração extrai e valida a sessão antes de executar o agente', async () => {
  const { orchestrate } = require('../lib/orchestrator'); let received;
  const agent = { id: 'a', runAgent: async msg => { received = msg.agentSessionId; } };
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: { getNode: () => agent } };
  const node = { id: 'a', warn: () => {} }, session = 'a'.repeat(32);
  const msg = { req: { headers: { 'x-session-id': session } }, res: {} };
  await orchestrate({ RED, node, agent, config: { sessionMode: 'http-header' }, msg });
  assert.equal(received, session); assert.equal(msg.agentSessionId, session);
  const invalid = { req: { headers: {} }, res: {} }; received = undefined;
  await assert.rejects(orchestrate({ RED, node, agent, config: { sessionMode: 'http-header' }, msg: invalid }), /sessão inválido/);
  assert.equal(invalid.statusCode, 400); assert.equal(received, undefined);
  await orchestrate({ RED, node, agent, config: { sessionMode: 'msg-property', sessionProperty: 'context.session' }, msg: { context: { session } } });
  assert.equal(received, session);
});


test('descrição RAG é incluída no contexto sem nova consulta e sem alterar documentos', async () => {
  const { orchestrate } = require('../lib/orchestrator'); let calls = 0;
  const nodes = { rag: { type: 'agent-rag-search', description: 'Políticas e ofertas TIM Pré', runRag: async msg => { calls++; msg.rag = { documents: [{ content: 'trecho' }] }; } } };
  const agent = { id: 'a', runAgent: async (msg, tools, context) => { assert.deepEqual(JSON.parse(context), { descricao_da_fonte: 'Políticas e ofertas TIM Pré', documentos: [{ content: 'trecho' }] }); } };
  const msg = { payload: 'consulta' };
  await orchestrate({ RED: { nodes: { getNode: id => nodes[id] } }, node: { id: 'a', warn: () => {} }, config: { rag: 'rag' }, msg, agent });
  assert.equal(calls, 1); assert.deepEqual(msg.rag.documents, [{ content: 'trecho' }]);
});

test('referências MCP e A2A resolvem a instância correta em subfluxos', async () => {
  const clientPath = require.resolve('../lib/mcp-client');
  const original = require(clientPath).connectMcp;
  const seen = [];
  require.cache[clientPath].exports.connectMcp = async server => { seen.push(server.id); return { tools: [], close: async () => {} }; };
  delete require.cache[require.resolve('../lib/orchestrator')];
  const { orchestrate } = require('../lib/orchestrator');
  const nodes = {};
  for (const instance of ['instance1', 'instance2']) {
    nodes[instance + '-mcp'] = { id: instance + '-mcp', type: 'mcp-server' };
    nodes[instance + '-child'] = { id: instance + '-child', type: 'ai-agent', name: 'Especialista', orchestrateAgent: async msg => { msg.payload = instance; } };
  }
  const RED = { nodes: { getNode: id => nodes[id] } };
  try {
    for (const instance of ['instance1', 'instance2']) {
      const agent = { id: instance + '-agent', _alias: 'agent', z: instance, runAgent: async (msg, tools) => { assert.equal(await tools[0].invoke({ message: 'teste' }), instance); } };
      await orchestrate({ RED, node: agent, agent, config: { servers: '["mcp"]', a2aAgents: '["child"]' }, msg: { payload: 'entrada' } });
    }
    assert.deepEqual(seen, ['instance1-mcp', 'instance2-mcp']);
  } finally { require.cache[clientPath].exports.connectMcp = original; }
});

test('Agent utiliza servidor MCP local sem conexão de rede', async () => {
  const { orchestrate } = require('../lib/orchestrator'); let invoked = false;
  const local = { id: 'server', type: 'local-mcp-server', getTools: () => [{ name: 'soma', invoke: async args => { invoked = true; return args.a + args.b; } }] };
  const RED = { nodes: { getNode: id => id === 'server' ? local : undefined } };
  const agent = { id: 'agent', runAgent: async (msg, tools) => { assert.equal(await tools[0].invoke({ a: 2, b: 3 }), 5); } };
  await orchestrate({ RED, node: agent, agent, config: { servers: '["server"]' }, msg: { payload: 'pedido' } });
  assert.equal(invoked, true);
});
