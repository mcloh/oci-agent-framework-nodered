'use strict';
const { orchestrate } = require('../lib/orchestrator');
const { sanitizeGuardrailError } = require('../lib/guardrails');
module.exports = function (RED) {
  function McpServer(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.allowedTools = config.allowedTools || '';
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  // Mantido para executar fluxos criados com versões anteriores.
  function Harness(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', async (msg, send, done) => {
      send = send || node.send.bind(node);
      try {
        await orchestrate({ RED, node, config, msg, agent: RED.nodes.getNode(config.agent) });
        send(msg);
        if (done) done();
      } catch (error) { sanitizeGuardrailError(msg, error); if (done) done(error); else node.error(error, msg); }
    });
  }
  RED.nodes.registerType('mcp-server', McpServer, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('agent-harness', Harness);
};
