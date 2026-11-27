'use strict';
const Ajv = require('ajv');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const { timingSafeEqual } = require('node:crypto');

function parseList(value) {
  let ids; try { ids = JSON.parse(value || '[]'); } catch { throw new Error('Lista de ferramentas MCP inválida'); }
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length || ids.length > 50) throw new Error('Lista de ferramentas MCP inválida');
  return ids;
}
function prepareSchema(value) {
  let schema; try { schema = JSON.parse(value || '{}'); } catch { throw new Error('JSON Schema da ferramenta inválido'); }
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || schema.type !== 'object') throw new Error('JSON Schema deve descrever um objeto');
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  return { schema, validate };
}
function requireBearer(req, res, token) {
  const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  const given = Buffer.from(match?.[1] || ''), expected = Buffer.from(token || '');
  if (!token || given.length !== expected.length || !timingSafeEqual(given, expected)) { res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'unauthorized' }); return false; }
  return true;
}
function makeMcpHandler({ name, getTools, token }) {
  return async (req, res) => {
    if (!requireBearer(req, res, token)) return;
    if (req.method !== 'POST') { res.set('Allow', 'POST'); return res.sendStatus(405); }
    const server = new Server({ name: name || 'Node-RED MCP', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: getTools().map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters })) }));
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const tool = getTools().find(t => t.name === request.params.name);
      if (!tool) throw new Error('Ferramenta MCP não autorizada ou inexistente');
      try {
        const result = await tool.invoke(request.params.arguments || {}, extra.signal);
        return { content: [{ type: 'text', text: typeof result === 'string' ? result : JSON.stringify(result) }] };
      } catch { return { isError: true, content: [{ type: 'text', text: 'Falha na execução da ferramenta MCP' }] }; }
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      res.on('close', () => { Promise.resolve(transport.close()).catch(() => {}); Promise.resolve(server.close()).catch(() => {}); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch { if (!res.headersSent) res.status(500).json({ error: 'mcp_unavailable' }); else res.end(); }
  };
}
module.exports = { parseList, prepareSchema, makeMcpHandler };
