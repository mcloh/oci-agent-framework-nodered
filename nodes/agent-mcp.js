'use strict';
const express = require('express');
const { parseList, prepareSchema, makeMcpHandler } = require('../lib/mcp-local');
const flow = require('../lib/mcp-flow');
const routesByRuntime = new WeakMap();

module.exports = function (RED) {
  function McpServer(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.allowedTools = config.allowedTools || '';
    this.agenteze = config.agenteze || '';
    this.upstream = config.upstream || '';
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  function McpTool(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.toolName = config.toolName || '';
    node.description = config.description || '';
    const timeoutMs = Math.min(300000, Math.max(1000, Number(config.timeoutMs) || 30000));
    let definition, error;
    try {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(node.toolName) || !node.description.trim()) throw new Error('Configure nome e descrição da ferramenta');
      definition = prepareSchema(config.schema);
      node.status({ fill: 'green', shape: 'dot', text: 'disponível' });
    } catch (err) { error = err; node.status({ fill: 'red', shape: 'ring', text: 'configuração inválida' }); }
    node.getDefinition = () => {
      if (error) throw error;
      return { name: node.toolName, description: node.description, parameters: definition.schema,
        invoke: async (args, signal, context) => {
          if (!definition.validate(args)) throw new Error('Argumentos MCP não correspondem ao schema');
          return flow.invoke({ tool: node, args, signal, context, timeoutMs, send: msg => node.send(msg) });
        } };
    };
    node.on('close', done => { flow.close(node.id); done(); });
  }
  function McpToolResponse(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', (msg, send, done) => {
      if (!flow.complete(msg)) node.warn('Chamada MCP ausente, encerrada ou expirada');
      if (done) done();
    });
  }
  function LocalMcpServer(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    let router, claimedPath;
    node.getTools = () => {
      const ids = parseList(config.tools);
      if (!ids.length) throw new Error('Selecione ao menos uma ferramenta MCP');
      const tools = ids.map(id => {
        const local = node._alias && node.z ? RED.nodes.getNode(node.z + '-' + id) : null;
        const tool = local || RED.nodes.getNode(id);
        if (!tool || tool.type !== 'mcp-tool' || typeof tool.getDefinition !== 'function') throw new Error('Ferramenta MCP selecionada não encontrada');
        return tool.getDefinition();
      });
      if (new Set(tools.map(t => t.name)).size !== tools.length) throw new Error('Nomes de ferramentas MCP duplicados');
      return tools;
    };
    try {
      if (config.expose === true) {
        const path = String(config.path || '').trim();
        if (!/^\/mcp\/[A-Za-z0-9_-]+$/.test(path)) throw new Error('Caminho deve ser /mcp/nome');
        if (!node.credentials?.token || node.credentials.token.length < 32) throw new Error('Token MCP deve ter pelo menos 32 caracteres');
        let routes = routesByRuntime.get(RED.httpNode);
        if (!routes) { routes = new Map(); routesByRuntime.set(RED.httpNode, routes); }
        if (routes.has(path)) throw new Error('Caminho MCP já está em uso por outro servidor local');
        router = express.Router(); router.use(express.json({ limit: '1mb' }));
        router.all('/', makeMcpHandler({ name: node.name, getTools: node.getTools, token: node.credentials.token }));
        RED.httpNode.use(path, router);
        routes.set(path, node.id); claimedPath = path;
        node.status({ fill: 'green', shape: 'dot', text: path });
      } else node.status({ fill: 'green', shape: 'dot', text: 'local' });
    } catch (error) { node.status({ fill: 'red', shape: 'ring', text: 'configuração inválida' }); node.error(error.message); }
    node.on('close', done => {
      if (claimedPath && routesByRuntime.get(RED.httpNode)?.get(claimedPath) === node.id) routesByRuntime.get(RED.httpNode).delete(claimedPath);
      if (router) {
        const stack = RED.httpNode.stack || RED.httpNode._router?.stack || [];
        const index = stack.findIndex(layer => layer.handle === router);
        if (index !== -1) stack.splice(index, 1);
      }
      done();
    });
  }
  RED.nodes.registerType('mcp-server', McpServer, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('local-mcp-server', LocalMcpServer, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('mcp-tool', McpTool);
  RED.nodes.registerType('mcp-tool-response', McpToolResponse);
};
