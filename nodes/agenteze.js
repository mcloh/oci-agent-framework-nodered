'use strict';
const { consoleBase, sendTrace } = require('../lib/agenteze');
const { buildTrace } = require('../lib/oracle-agent-logs');

module.exports = function (RED) {
  function AgentezeProject(config) {
    RED.nodes.createNode(this, config);
    this.consoleUrl = config.consoleUrl;
    try { consoleBase(this.consoleUrl); } catch (error) { this.error(error.message); }
  }
  function AgentezeTrace(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', async (msg, send, done) => {
      send = send || node.send.bind(node);
      try {
        const project = RED.nodes.getNode(config.project);
        if (!project || project.type !== 'agenteze-project') throw new Error('Selecione o projeto Agenteze');
        const doc = buildTrace(msg);
        const result = await sendTrace(project, doc);
        msg.agentLogStore = { operation: 'console', traceId: result?.trace || doc.traceId, status: doc.status, events: doc.events.length };
        node.status({ fill: 'green', shape: 'dot', text: 'enviado' });
        send(msg); if (done) done();
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'falha no envio' });
        // Nunca propaga a mensagem bruta: pode conter dados da conversa.
        const safe = new Error(error.code === 'AGENTEZE_DENIED' ? 'Console Agenteze recusou o trace' : 'Falha ao enviar trace à Console Agenteze');
        if (done) done(safe); else node.error(safe, msg);
      }
    });
  }
  RED.nodes.registerType('agenteze-project', AgentezeProject, { credentials: { token: { type: 'password' } } });
  RED.nodes.registerType('agenteze-trace', AgentezeTrace);
};
