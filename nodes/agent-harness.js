'use strict';
const { connectMcp } = require('../lib/mcp-client');
const { sanitizeGuardrailError } = require('../lib/guardrails');
module.exports = function (RED) {
  function McpServer(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.allowedTools = config.allowedTools || '';
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  function Harness(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', async (msg, send, done) => {
      send = send || node.send.bind(node);
      const sessions = [];
      let failure;
      try {
        const sessionMode = config.sessionMode || 'passthrough';
        if (sessionMode !== 'passthrough') {
          let sessionId;
          if (sessionMode === 'http-header') {
            const header = (config.sessionHeader || 'x-session-id').toLowerCase();
            sessionId = msg.req?.headers?.[header];
          } else if (sessionMode === 'msg-property') {
            sessionId = RED.util.getMessageProperty(msg, config.sessionProperty || 'sessionId');
          } else throw new Error('Origem de sessão inválida');
          if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(sessionId)) {
            if (msg.req && msg.res) {
              msg.statusCode = 400;
              msg.payload = { error: 'Identificador de sessão obrigatório: use 32 a 128 caracteres alfanuméricos, hífen ou sublinhado' };
            }
            throw new Error('Identificador de sessão inválido');
          }
          msg.agentSessionId = sessionId;
        }
        const agent = RED.nodes.getNode(config.agent);
        if (!agent || typeof agent.runAgent !== 'function') throw new Error('Selecione um node de agente válido');
        const precheck = typeof agent.precheckInput === 'function' ? await agent.precheckInput(msg) : null;
        let context = '';
        if (config.rag) {
          const rag = RED.nodes.getNode(config.rag);
          if (!rag || rag.type !== 'agent-rag-search' || typeof rag.runRag !== 'function') throw new Error('Selecione um node RAG search válido');
          await rag.runRag(msg);
          context = JSON.stringify(msg.rag.documents);
        }
        let ids;
        try { ids = JSON.parse(config.servers || '[]'); } catch { throw new Error('Lista de servidores MCP inválida'); }
        if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.length > 10) throw new Error('Lista de servidores MCP inválida');
        for (const id of ids) {
          const server = RED.nodes.getNode(id);
          if (!server || server.type !== 'mcp-server') throw new Error('Servidor MCP configurado não encontrado');
          sessions.push(await connectMcp(server));
        }
        await agent.runAgent(msg, sessions.flatMap(s => s.tools), context, precheck);
      } catch (error) { failure = error; }
      finally { for (const session of sessions.reverse()) { try { await session.close(); } catch { node.warn('Falha ao encerrar sessão MCP'); } } }
      if (failure) { sanitizeGuardrailError(msg, failure); if (done) done(failure); else node.error(failure, msg); }
      else { send(msg); if (done) done(); }
    });
  }
  RED.nodes.registerType('mcp-server', McpServer, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('agent-harness', Harness);
};
