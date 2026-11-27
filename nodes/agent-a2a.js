'use strict';
const { createServer } = require('../lib/a2a-server');
const a2aFlow = require('../lib/a2a-flow');
const { record } = require('../lib/agent-log');
module.exports = function (RED) {
  function RemoteAgent(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.toolName = config.toolName;
    this.description = config.description;
    this.timeoutMs = config.timeoutMs;
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  function A2AIn(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const path = String(config.path || '').trim();
    let mounted;
    try {
      if (!/^\/a2a\/[A-Za-z0-9_-]+$/.test(path)) throw new Error('O caminho deve ser /a2a/nome, sem parâmetros ou curingas');
      const timeoutMs = Math.min(600000, Math.max(1000, Number(config.timeoutMs) || 120000));
      mounted = createServer({ name: config.name, description: config.description, publicUrl: config.publicUrl, token: node.credentials?.token,
        pushUrls: String(config.pushUrls || '').split('\n').map(x => x.trim()).filter(Boolean),
        run: ({ request, signal }) => a2aFlow.dispatch({ request, signal, nodeId: node.id, timeoutMs, send: msg => node.send(msg) }) });
      RED.httpNode.use(path, mounted.router);
      if (config.wellKnown === true) RED.httpNode.use('/.well-known/agent-card.json', mounted.cardHandler);
      node.status({ fill: 'green', shape: 'dot', text: path });
    } catch (error) { node.status({ fill: 'red', shape: 'ring', text: 'configuração inválida' }); node.error(error.message); }
    node.on('close', function(done) {
      a2aFlow.close(node.id);
      if (mounted) {
        mounted.executor.close();
        const stack = RED.httpNode.stack || RED.httpNode._router?.stack || [];
        for (const handler of [mounted.router, mounted.cardHandler]) {
          const index = stack.findIndex(layer => layer.handle === handler);
          if (index !== -1) stack.splice(index, 1);
        }
      }
      done();
    });
  }
  function A2AOut(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', function(msg, send, done) {
      if (a2aFlow.lookup(msg)) record(msg, node, msg._a2a.id, 'a2a.response', msg.error ? 'error' : 'completed');
      if (!a2aFlow.resolve(msg)) node.warn('Tarefa A2A ausente, encerrada ou expirada');
      if (done) done();
    });
  }
  RED.nodes.registerType('a2a-in', A2AIn, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('a2a-out', A2AOut);
  RED.nodes.registerType('remote-agent', RemoteAgent, { credentials: { token: { type: 'password' } } });
};
