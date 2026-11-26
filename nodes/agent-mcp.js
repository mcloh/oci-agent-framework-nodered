'use strict';
module.exports = function (RED) {
  function McpServer(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint;
    this.allowedTools = config.allowedTools || '';
    this.on('input', (msg, send, done) => { (send || this.send.bind(this))(msg); if (done) done(); });
  }
  RED.nodes.registerType('mcp-server', McpServer, { credentials: { token: { type: 'password' } } });
};
