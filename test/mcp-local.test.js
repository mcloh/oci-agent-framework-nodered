'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { EventEmitter } = require('node:events');
const { connectMcp } = require('../lib/mcp-client');

function setup() {
  const types = {}, nodes = {}, http = express.Router();
  const RED = { httpNode: http, nodes: {
    registerType: (name, ctor) => { types[name] = ctor; }, getNode: id => nodes[id],
    createNode: (node, config) => { const e = new EventEmitter(); node.on = e.on.bind(e); node.emit = e.emit.bind(e); Object.assign(node, { id: config.id, type: config.type, name: config.name, z: config.z, _alias: config._alias, credentials: config.credentials || {} }); node.status = () => {}; node.warn = () => {}; node.error = e => { throw new Error(e); }; }
  } };
  require('../nodes/agent-mcp')(RED);
  return { types, nodes, http, RED };
}
function makeTool(types, overrides = {}) {
  return new types['mcp-tool']({ id: 'tool', type: 'mcp-tool', toolName: 'soma', description: 'Soma dois números', schema: '{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"],"additionalProperties":false}', ...overrides });
}

test('ferramenta local executa fluxo, valida schema e devolve payload', async () => {
  const { types, nodes } = setup(); const tool = nodes.tool = makeTool(types);
  const out = new types['mcp-tool-response']({ id: 'out' }); let count = 0;
  tool.send = msg => { count++; msg.payload = { resultado: msg.payload.a + msg.payload.b }; out.emit('input', msg, null, () => {}); };
  const server = new types['local-mcp-server']({ id: 'server', type: 'local-mcp-server', tools: '["tool"]' });
  const definition = server.getTools()[0];
  assert.equal(definition.description, 'Soma dois números'); assert.deepEqual(await definition.invoke({ a: 2, b: 3 }), { resultado: 5 });
  await assert.rejects(definition.invoke({ a: 2, b: '3' }), /schema/); assert.equal(count, 1);
  tool.emit('close', () => {}); server.emit('close', () => {});
});

test('endpoint externo exige token e publica tools MCP reais', async () => {
  const { types, nodes, http } = setup(); const tool = nodes.tool = makeTool(types);
  const out = new types['mcp-tool-response']({ id: 'out' });
  tool.send = msg => { msg.payload = { resultado: msg.payload.a + msg.payload.b }; out.emit('input', msg, null, () => {}); };
  const local = new types['local-mcp-server']({ id: 'server', type: 'local-mcp-server', name: 'Local', tools: '["tool"]', expose: true, path: '/mcp/local', credentials: { token: 'x'.repeat(32) } });
  const app = express(); app.use(http);
  const listener = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${listener.address().port}`;
  const original = global.fetch; global.fetch = (url, init) => original(String(url).replace('https://mcp.example', base), init);
  try {
    const denied = await original(base + '/mcp/local', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); assert.equal(denied.status, 401);
    const client = await connectMcp({ endpoint: 'https://mcp.example/mcp/local', allowedTools: 'soma', credentials: { token: 'x'.repeat(32) } });
    try { const result = JSON.parse(await client.tools[0].invoke({ a: 8, b: 4 })); assert.deepEqual(JSON.parse(result.content[0].text), { resultado: 12 }); }
    finally { await client.close(); }
  } finally { global.fetch = original; local.emit('close', () => {}); tool.emit('close', () => {}); await new Promise(resolve => listener.close(resolve)); }
});

test('servidor local resolve ferramenta na instância de subfluxo', () => {
  const { types, nodes } = setup();
  nodes['sub1-tool'] = makeTool(types, { id: 'sub1-tool', z: 'sub1', _alias: 'tool' });
  nodes['sub2-tool'] = makeTool(types, { id: 'sub2-tool', z: 'sub2', _alias: 'tool', toolName: 'outra' });
  const local = new types['local-mcp-server']({ id: 'sub2-server', z: 'sub2', _alias: 'server', tools: '["tool"]' });
  assert.equal(local.getTools()[0].name, 'outra'); local.emit('close', () => {});
});

test('cancelamento, timeout e retorno tardio não resolvem outra chamada', async () => {
  const { types } = setup(); const tool = makeTool(types, { timeoutMs: 1000 }); let msg;
  tool.send = value => { msg = value; };
  const controller = new AbortController(); const request = tool.getDefinition().invoke({ a: 1, b: 2 }, controller.signal);
  controller.abort(); await assert.rejects(request, /cancelada/);
  const out = new types['mcp-tool-response']({ id: 'out' }); let done = false;
  out.emit('input', msg, null, () => { done = true; }); assert.equal(done, true);
  tool.emit('close', () => {});
});

test('log acompanha o fluxo da ferramenta e retorna ao Agent sem duplicar eventos', async () => {
  const { types } = setup(); const tool = makeTool(types);
  const out = new types['mcp-tool-response']({ id: 'out' });
  const log = [{ id: 'anterior', event: 'harness', status: 'started' }];
  tool.send = original => {
    const msg = JSON.parse(JSON.stringify(original));
    msg.agentLog.push({ id: 'funcao', event: 'function', status: 'completed' });
    msg.payload = 'ok'; out.emit('input', msg, null, () => {});
  };
  assert.equal(await tool.getDefinition().invoke({ a: 1, b: 2 }, undefined, { agentLog: log, parentRunId: 'pai' }), 'ok');
  assert.deepEqual(log.map(item => item.event), ['harness', 'mcp.tool', 'function', 'mcp.tool']);
  assert.equal(log.filter(item => item.id === 'anterior').length, 1);
  assert.equal(log.at(-1).parentRunId, 'pai');
  tool.emit('close', () => {});
});

test('ferramenta não respondida expira e ignora resposta tardia', async () => {
  const { types } = setup(); const tool = makeTool(types, { timeoutMs: 1000 }); let message;
  tool.send = msg => { message = msg; };
  await assert.rejects(tool.getDefinition().invoke({ a: 1, b: 2 }), /Timeout/);
  const out = new types['mcp-tool-response']({ id: 'out' }); let done = false;
  message.payload = 'atrasado'; out.emit('input', message, null, () => { done = true; }); assert.ok(done);
  tool.emit('close', () => {});
});

test('rejeita caminhos duplicados entre servidores locais', () => {
  const { types } = setup(), config = { name: 'MCP', expose: true, path: '/mcp/duplicado', credentials: { token: 'x'.repeat(32) } };
  const first = new types['local-mcp-server']({ ...config, id: 'primeiro' });
  assert.throws(() => new types['local-mcp-server']({ ...config, id: 'segundo' }), /já está em uso/);
  first.emit('close', () => {});
  const next = new types['local-mcp-server']({ ...config, id: 'novo' }); next.emit('close', () => {});
});
