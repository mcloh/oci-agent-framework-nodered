'use strict';
const express = require('express');
const { timingSafeEqual } = require('node:crypto');
const { AgentCard } = require('@a2a-js/sdk');
const { DefaultRequestHandler, InMemoryTaskStore, InMemoryPushNotificationStore, V1PushNotificationSerializer } = require('@a2a-js/sdk/server');
const { V03PushNotificationSerializer } = require('@a2a-js/sdk/compat/v0_3/server');
const { agentCardHandler, jsonRpcHandler, restHandler } = require('@a2a-js/sdk/server/express');
const { createExecutor } = require('./a2a-executor');

function createServer({ name, description, publicUrl, token, pushUrls = [], run }) {
  const url = new URL(publicUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Informe URL pública HTTPS sem credenciais, query ou fragmento');
  if (typeof token !== 'string' || token.length < 32) throw new Error('Configure um token A2A com pelo menos 32 caracteres');
  if (typeof name !== 'string' || !name.trim() || typeof description !== 'string' || !description.trim()) throw new Error('Configure nome e descrição do Agent Card');
  const allowed = new Set(pushUrls.map(value => {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password || u.hash) throw new Error('Webhooks A2A permitidos devem usar HTTPS');
    return u.href;
  }));
  const pushStore = new InMemoryPushNotificationStore();
  const save = pushStore.save.bind(pushStore);
  pushStore.save = async (taskId, context, config) => {
    let webhook; try { webhook = new URL(config.url).href; } catch { throw new Error('Webhook A2A inválido'); }
    if (!allowed.has(webhook)) throw new Error('Webhook A2A não permitido');
    config.url = webhook;
    return save(taskId, context, config);
  };
  const v1 = new V1PushNotificationSerializer(), v03 = new V03PushNotificationSerializer();
  const sender = { async send(event, context, task) {
    const payload = event.payload;
    const taskId = payload?.$case === 'task' ? payload.value.id : payload?.value?.taskId;
    if (!taskId) return;
    for (const { config, wireVersion } of await pushStore.loadWithMetadata(taskId, context)) {
      if (!allowed.has(config.url)) continue;
      const serialized = (wireVersion === '0.3' ? v03 : v1).serialize(event, task);
      const headers = { 'content-type': serialized.contentType };
      if (config.authentication?.scheme && config.authentication?.credentials) headers.authorization = `${config.authentication.scheme} ${config.authentication.credentials}`;
      else if (config.token) headers['x-a2a-notification-token'] = config.token;
      try { await fetch(config.url, { method: 'POST', headers, body: serialized.body, redirect: 'error', signal: AbortSignal.timeout(5000) }); } catch { /* Delivery failures must not expose secrets or block the task. */ }
    }
  } };
  const endpoint = url.href.replace(/\/$/, '');
  const card = AgentCard.fromJSON({ name: name.trim(), description: description.trim(), version: '1.0.0',
    supportedInterfaces: [{ url: endpoint, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { url: endpoint, protocolBinding: 'JSONRPC', protocolVersion: '0.3' }, { url: endpoint + '/rest', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
    capabilities: { streaming: true, pushNotifications: allowed.size > 0 },
    securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: 'bearer' } } }, securityRequirements: [{ schemes: { bearer: { list: [] } } }],
    defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain'],
    skills: [{ id: 'agent', name: name.trim(), description: description.trim(), tags: ['agent'] }] });
  const executor = createExecutor(run);
  const handler = new DefaultRequestHandler(card, new InMemoryTaskStore(), executor, undefined, allowed.size ? pushStore : undefined, allowed.size ? sender : undefined);
  const router = express.Router();
  const legacyCompat = { enabled: true };
  const cardHandler = agentCardHandler({ agentCardProvider: handler, legacyCompat });
  router.use('/.well-known/agent-card.json', cardHandler);
  router.use((req, res, next) => {
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    const given = Buffer.from(match?.[1] || ''), expected = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return res.status(401).set('WWW-Authenticate', 'Bearer').json({ error: 'unauthorized' });
    next();
  });
  router.use(express.json({ limit: '1mb', type: ['application/json', 'application/a2a+json'] }));
  const userBuilder = async () => ({ isAuthenticated: true, userName: 'bearer-client' });
  router.use('/rest', restHandler({ requestHandler: handler, userBuilder, legacyCompat }));
  router.use(jsonRpcHandler({ requestHandler: handler, userBuilder, legacyCompat }));
  return { router, cardHandler, executor, handler };
}
module.exports = { createServer };
