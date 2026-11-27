'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { dispatch, resolve, lookup } = require('../lib/a2a-flow');

test('mesmo contexto A2A mantém a sessão isolada por endpoint', async () => {
  const sessions = [];
  for (const nodeId of ['a', 'a', 'b']) {
    const controller = new AbortController();
    await dispatch({ request: { contextId: 'ctx', taskId: 'task', userMessage: { parts: [{ content: { $case: 'text', value: 'olá' } }] } }, nodeId, signal: controller.signal, timeoutMs: 1000, send: msg => { sessions.push(lookup(msg).sessionId); msg.payload = 'ok'; resolve(msg); } });
  }
  assert.equal(sessions[0], sessions[1]); assert.notEqual(sessions[0], sessions[2]);
});
