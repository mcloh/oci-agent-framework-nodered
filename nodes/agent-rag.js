'use strict';
const { randomUUID } = require('node:crypto');
const { callRag, scope } = require('../lib/rag-service');
const { executionContext, executionToken } = require('../lib/agenteze');

module.exports = function (RED) {
  function RagConfig(config) {
    RED.nodes.createNode(this, config);
    this.baseUrl = config.baseUrl;
    this.agenteze = config.agenteze || '';
    this.upstream = config.upstream || '';
    this.timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 30000;
  }
  function registerNode(type, operation) {
    function RagNode(config) {
      RED.nodes.createNode(this, config);
      const node = this;
      if (operation === 'search') node.description = typeof config.description === 'string' ? config.description.trim().slice(0, 500) : '';
      node.runRag = async (msg, execution) => {
          const settings = RED.nodes.getNode(config.rag);
          if (!settings) throw new Error('Configure o serviço RAG');
          const value = (key, fallback) => {
            const raw = config[key] === undefined ? fallback : config[key];
            const type = config[key + 'Type'] || 'msg';
            if (type === 'msg') return RED.util.getMessageProperty(msg, raw);
            if (type === 'str' || type === 'num') return raw;
            throw new Error(`Tipo de entrada inválido para ${key}`);
          };
          const segment = scope({ client: value('client', 'client'), project: value('project', 'project') });
          const text = value('text', 'payload');
          if (typeof text !== 'string' || !text.trim()) throw new Error('A entrada de texto deve conter texto não vazio');
          let payload;
          if (operation === 'search') {
            const limit = config.limitType === 'msg' ? Number(RED.util.getMessageProperty(msg, config.limit)) : Number(config.limit === undefined ? 5 : config.limit);
            if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Limite deve estar entre 1 e 50');
            payload = { ...segment, text, limit };
          } else {
            const source = value('source', 'source');
            const title = value('title', 'title');
            if (typeof source !== 'string' || !source.trim()) throw new Error('Informe a fonte');
            if (title != null && typeof title !== 'string') throw new Error('O título deve ser texto');
            payload = { ...segment, source, title: title || null, content: text };
          }
          let target = { baseUrl: settings.baseUrl, apiKey: settings.credentials?.apiKey };
          if (settings.agenteze) {
            const project = RED.nodes.getNode(settings.agenteze);
            if (!project || project.type !== 'agenteze-project' || !settings.upstream) throw new Error('Configure projeto e destino Agenteze no serviço RAG');
            const context = execution || executionContext({ runId: typeof msg._msgid === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(msg._msgid) ? msg._msgid : randomUUID(), agentKey: null });
            const issued = await executionToken(project, context, { audience: 'rag:' + settings.upstream, node: node.id });
            target = { baseUrl: issued.endpoint, bearer: issued.token };
          }
          const result = await callRag({ ...target, operation, payload, timeoutMs: settings.timeoutMs });
          if (operation === 'search' && !Array.isArray(result.results)) throw new Error('Resposta de busca RAG inválida');
          if (operation === 'ingest' && (!Number.isInteger(result.document_id) || !Number.isInteger(result.chunks))) throw new Error('Resposta de ingestão RAG inválida');
          msg.rag = operation === 'search' ? { documents: result.results } : result;
          return msg;
      };
      node.on('input', async (msg, send, done) => {
        send = send || node.send.bind(node);
        try {
          await node.runRag(msg);
          send(msg);
          if (done) done();
        } catch (err) { if (done) done(err); else node.error(err, msg); }
      });
    }
    RED.nodes.registerType(type, RagNode);
  }
  RED.nodes.registerType('agent-rag-config', RagConfig, { credentials: { apiKey: { type: 'password' } } });
  registerNode('agent-rag-search', 'search');
  registerNode('agent-rag-ingest', 'ingest');
};
