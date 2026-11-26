'use strict';
module.exports = function (RED) {
  function RemoteAgent(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.toolName = config.toolName;
    this.description = config.description;
    this.timeoutMs = config.timeoutMs;
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  RED.nodes.registerType('remote-agent', RemoteAgent, { credentials: { token: { type: 'password' } } });
};
