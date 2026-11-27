'use strict';
const path = require('node:path');
const oracledb = require('oracledb');
const crypto = require('node:crypto');
const store = require('../lib/oracle-agent-logs');

module.exports = function (RED) {
  function OracleConnection(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    let poolPromise, closing = false;
    node.getPool = async () => {
      if (closing) throw new Error('Conexão Oracle encerrando');
      if (!poolPromise) {
        if (!config.user || !config.connectString || !config.walletDir || !path.isAbsolute(config.walletDir) || !node.credentials?.password || !node.credentials?.walletPassword) throw new Error('Configure usuário, alias, wallet e credenciais Oracle');
        poolPromise = oracledb.createPool({ user: config.user, password: node.credentials.password, connectString: config.connectString,
          configDir: config.walletDir, walletLocation: config.walletDir, walletPassword: node.credentials.walletPassword,
          poolMin: 0, poolMax: 2, poolIncrement: 1, poolTimeout: 60, queueMax: 50, queueTimeout: 10000 }).catch(error => { poolPromise = undefined; throw error; });
      }
      return poolPromise;
    };
    node.on('close', async done => {
      closing = true;
      try { if (poolPromise) await (await poolPromise).close(5); } catch { /* Node-RED is closing. */ }
      done();
    });
  }
  function OracleAgentLogs(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    const operation = config.operation || 'save';
    node.on('input', async (msg, send, done) => {
      send = send || node.send.bind(node);
      try {
        const settings = RED.nodes.getNode(config.connection);
        if (!settings || typeof settings.getPool !== 'function') throw new Error('Conexão Oracle não configurada');
        const pool = await settings.getPool();
        if (operation === 'save') msg.agentLogStore = { operation: 'save', ...await store.save(pool, oracledb, msg) };
        else if (operation === 'query') msg.agentLogStore = { operation: 'query', documents: await store.query(pool, oracledb, msg.logQuery) };
        else throw new Error('Operação de logs inválida');
        node.status({ fill: 'green', shape: 'dot', text: operation === 'save' ? 'gravado' : 'consultado' });
        send(msg); if (done) done();
      } catch (error) {
        node.status({ fill: 'red', shape: 'ring', text: 'erro de logs' });
        const code = /^(ORA|NJS|DPI|DPY)-\d+/.exec(error.code || error.message || '')?.[0];
        const safe = new Error(code ? `Falha no armazenamento Oracle (${code})` : 'Falha no armazenamento ou filtro de logs');
        if (done) done(safe); else node.error(safe, msg);
      }
    });
  }
  function AgentLogsAccess(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.on('input', (msg, send, done) => {
      send = send || node.send.bind(node);
      const token = node.credentials?.token || '';
      const authorization = msg.req?.headers?.authorization || '';
      const provided = /^Bearer ([^\s]+)$/i.exec(authorization)?.[1] || '';
      const digest = value => crypto.createHash('sha256').update(value).digest();
      msg.headers = { ...(msg.headers || {}), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
      if (token.length < 32 || !provided || !crypto.timingSafeEqual(digest(token), digest(provided))) {
        msg.statusCode = 401; msg.payload = { error: 'unauthorized' }; send([null, msg]); if (done) done(); return;
      }
      try {
        msg.logQuery = store.parseQuery(msg.req?.method === 'POST' ? msg.payload : (msg.req?.query || {}));
        send([msg, null]); if (done) done();
      } catch {
        msg.statusCode = 400; msg.payload = { error: 'invalid_filter' }; send([null, msg]); if (done) done();
      }
    });
  }
  RED.nodes.registerType('oracle-db-config', OracleConnection, { credentials: { password: { type: 'password' }, walletPassword: { type: 'password' } } });
  RED.nodes.registerType('oracle-agent-logs', OracleAgentLogs);
  RED.nodes.registerType('agent-logs-access', AgentLogsAccess, { credentials: { token: { type: 'password' } } });
};
