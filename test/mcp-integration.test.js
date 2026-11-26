'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { createMcpExpressApp } = require('@modelcontextprotocol/sdk/server/express.js');
const { z } = require('zod/v4');
const { connectMcp } = require('../lib/mcp-client');
if (!globalThis.crypto) globalThis.crypto = require('node:crypto').webcrypto;

test('cliente MCP negocia, descobre e executa ferramenta permitida', async () => {
  const app = createMcpExpressApp();
  app.post('/mcp', async (req, res) => {
    const server = new McpServer({ name: 'test', version: '1' });
    server.registerTool('echo', { description: 'eco', inputSchema: { text: z.string() } }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    res.on('close', () => { transport.close(); server.close(); });
    await transport.handleRequest(req, res, req.body);
  });
  app.get('/mcp', (_, res) => res.sendStatus(405));
  app.delete('/mcp', (_, res) => res.sendStatus(405));
  const listener = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const original = global.fetch;
  global.fetch = (url, init) => original(String(url).replace('https://mcp.example', `http://127.0.0.1:${listener.address().port}`), init);
  try {
    const session = await connectMcp({ endpoint: 'https://mcp.example/mcp', allowedTools: 'echo' });
    try {
      assert.deepEqual(session.tools.map(tool => tool.name), ['echo']);
      const result = JSON.parse(await session.tools[0].invoke({ text: 'teste' }));
      assert.equal(result.content[0].text, 'teste');
    } finally { await session.close(); }
  } finally { global.fetch = original; await new Promise(resolve => listener.close(resolve)); }
});
