'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { makeA2ATool } = require('../lib/a2a-client');

test('A2A acompanha tarefa assíncrona via JSON-RPC', async () => {
  const methods = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.setEncoding('utf8'); req.on('data', part => { body += part; });
    req.on('end', () => {
      const request = JSON.parse(body); methods.push(request.method);
      const result = request.method === 'message/send'
        ? { kind: 'task', id: 'task-1', status: { state: 'working' } }
        : { kind: 'task', id: 'task-1', status: { state: 'completed' }, artifacts: [{ parts: [{ kind: 'text', text: 'resultado' }] }] };
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const original = global.fetch;
  global.fetch = (url, init) => original(String(url).replace('https://agent.example', `http://127.0.0.1:${server.address().port}`), init);
  try {
    const tool = makeA2ATool({ endpoint: 'https://agent.example/a2a', toolName: 'agent_test', timeoutMs: 5000 });
    assert.equal(await tool.invoke({ message: 'consulta' }), 'resultado');
    assert.deepEqual(methods, ['message/send', 'tasks/get']);
  } finally { global.fetch = original; await new Promise(resolve => server.close(resolve)); }
});
