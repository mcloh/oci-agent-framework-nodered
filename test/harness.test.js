'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('harness orquestra RAG, MCP e agente e fecha a sessão antes de concluir', async () => {
  const clientPath = require.resolve('../lib/mcp-client');
  const original = require(clientPath).connectMcp;
  const steps = [];
  require.cache[clientPath].exports.connectMcp = async () => ({ tools: [{ name: 'tool' }], close: async () => steps.push('close') });
  delete require.cache[require.resolve('../nodes/agent-harness')];
  const register = require('../nodes/agent-harness');
  const nodes = {
    agent: { runAgent: async (msg, tools, context) => { steps.push('agent'); assert.equal(tools[0].name, 'tool'); assert.equal(JSON.parse(context)[0].content, 'fonte'); msg.payload = 'resposta'; } },
    rag: { type: 'agent-rag-search', runRag: async msg => { steps.push('rag'); msg.rag = { documents: [{ content: 'fonte' }] }; } },
    mcp: { type: 'mcp-server' }
  };
  const types = {};
  const RED = { nodes: { createNode: n => { n.on = (_, cb) => { n.handler = cb; }; n.warn = () => {}; }, getNode: id => nodes[id], registerType: (n, fn) => { types[n] = fn; } } };
  try {
    register(RED);
    const node = new types['agent-harness']({ agent: 'agent', rag: 'rag', servers: '["mcp"]' });
    let sent; let error;
    await node.handler({ payload: 'pergunta' }, msg => { steps.push('send'); sent = msg; }, err => { error = err; });
    assert.equal(error, undefined); assert.equal(sent.payload, 'resposta');
    assert.deepEqual(steps, ['rag', 'agent', 'close', 'send']);
  } finally { require.cache[clientPath].exports.connectMcp = original; }
});

test('MCP exige endpoint seguro e lista explícita de ferramentas', async () => {
  const { connectMcp } = require('../lib/mcp-client');
  await assert.rejects(connectMcp({ endpoint: 'http://example.test/mcp', allowedTools: 'test' }), /HTTPS/);
  await assert.rejects(connectMcp({ endpoint: 'https://example.test/mcp', allowedTools: '' }), /explícita/);
});

test('harness extrai e valida a sessão antes de executar o agente', async () => {
  const types = {}; let received;
  const agent = { runAgent: async msg => { received = msg.agentSessionId; } };
  const RED = { util: { getMessageProperty: (msg, path) => path.split('.').reduce((v, k) => v?.[k], msg) }, nodes: { createNode: n => { n.on = (_, cb) => { n.handler = cb; }; n.warn = () => {}; }, getNode: () => agent, registerType: (n, fn) => { types[n] = fn; } } };
  require('../nodes/agent-harness')(RED);
  const harness = new types['agent-harness']({ agent: 'a', servers: '[]', sessionMode: 'http-header' });
  const session = 'a'.repeat(32); let err; let sent;
  await harness.handler({ req: { headers: { 'x-session-id': session } }, res: {} }, msg => { sent = msg; }, e => { err = e; });
  assert.equal(err, undefined); assert.equal(received, session); assert.equal(sent.agentSessionId, session);
  const invalid = { req: { headers: {} }, res: {} }; received = undefined;
  await harness.handler(invalid, () => assert.fail('não deve enviar'), e => { err = e; });
  assert.match(err.message, /sessão inválido/); assert.equal(invalid.statusCode, 400); assert.equal(received, undefined);
  const fromMessage = new types['agent-harness']({ agent: 'a', servers: '[]', sessionMode: 'msg-property', sessionProperty: 'context.session' });
  await fromMessage.handler({ context: { session } }, () => {}, e => { err = e; });
  assert.equal(err, undefined); assert.equal(received, session);
});
