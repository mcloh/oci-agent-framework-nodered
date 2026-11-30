'use strict';
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { policyError } = require('./agenteze');

class McpRateLimitError extends Error {
  constructor() { super('Servidor MCP temporariamente limitado'); this.name = 'McpRateLimitError'; this.code = 'MCP_RATE_LIMITED'; }
}
function normalizeMcpError(error) {
  if (error?.code === 429) return new McpRateLimitError();
  return policyError(error) || error;
}
function allowedSet(server) {
  const allowed = new Set((server.allowedTools || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean));
  if (!allowed.size) throw new Error('Configure uma lista explícita de ferramentas MCP permitidas');
  return allowed;
}
async function connectMcp(server) {
  const url = new URL(server.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('O endpoint MCP deve usar HTTPS sem credenciais, query ou fragmento na URL');
  const allowed = allowedSet(server);
  const transport = new StreamableHTTPClientTransport(url, { fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }), requestInit: { headers: server.credentials?.token ? { Authorization: `Bearer ${server.credentials.token}` } : {} } });
  const client = new Client({ name: 'node-red-agent-framework', version: '0.3.0' });
  const timeout = 30000;
  try {
    await client.connect(transport, { timeout });
    const found = []; let cursor; let pages = 0;
    do {
      const result = await client.listTools(cursor ? { cursor } : {}, { timeout });
      found.push(...result.tools);
      cursor = result.nextCursor;
      if (++pages > 20) throw new Error('Número excessivo de páginas de ferramentas MCP');
    } while (cursor);
    const selectTools = selection => {
      const names = selection instanceof Set ? selection : allowedSet(selection);
      for (const name of names) if (!found.some(t => t.name === name)) throw new Error(`Ferramenta MCP permitida não encontrada: ${name}`);
      return found.filter(t => names.has(t.name)).map(t => ({ name: t.name, description: t.description || '', parameters: t.inputSchema, invoke: async (args, signal) => {
        let result;
        try { result = await client.callTool({ name: t.name, arguments: args }, undefined, { timeout, signal }); }
        catch (error) { throw normalizeMcpError(error); }
        if (result.isError) throw new Error(`Ferramenta MCP falhou: ${t.name}`);
        return JSON.stringify(result);
      } }));
    };
    return { tools: selectTools(allowed), selectTools, close: () => client.close() };
  } catch (error) { await client.close().catch(() => {}); throw normalizeMcpError(error); }
}
module.exports = { connectMcp, McpRateLimitError, normalizeMcpError };
