'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('registra os nodes suportados pelo framework', () => {
  const types = [];
  const RED = { nodes: { registerType: name => types.push(name) } };
  for (const path of ['../nodes/agent-framework', '../nodes/agent-mcp', '../nodes/agent-a2a', '../nodes/agent-rag', '../nodes/oracle-agent-logs']) require(path)(RED);
  for (const name of ['ai-agent', 'mcp-server', 'local-mcp-server', 'mcp-tool', 'mcp-tool-response', 'remote-agent', 'a2a-in', 'a2a-out', 'agent-rag-search', 'agent-rag-ingest', 'oracle-db-config', 'oracle-agent-logs', 'agent-logs-access']) assert.ok(types.includes(name), name);
  assert.equal(types.length, new Set(types).size);
  assert.ok(!types.includes('agent-tool-http'));
});
