'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { record } = require('./agent-log');
const pending = new Map();

function dispatch({ request, signal, send, nodeId, timeoutMs }) {
  const id = randomUUID();
  const sessionId = createHash('sha256').update(nodeId).update('\0').update(request.contextId).digest('hex');
  const parts = request.userMessage.parts || [];
  const text = parts.filter(p => p.content?.$case === 'text').map(p => p.content.value).join('\n');
  return new Promise((resolve, reject) => {
    let timer;
    const finish = (error, value) => {
      if (!pending.has(id)) return;
      pending.delete(id); clearTimeout(timer); signal.removeEventListener('abort', aborted);
      if (error) reject(error); else resolve(value);
    };
    const aborted = () => finish(new Error('Tarefa cancelada'));
    pending.set(id, { finish, sessionId, signal, nodeId });
    timer = setTimeout(() => finish(new Error('Timeout aguardando A2A-out')), timeoutMs);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) return aborted();
    try {
      const msg = { payload: parts.every(p => p.content?.$case === 'text') ? text : JSON.stringify(parts), a2a: { taskId: request.taskId, contextId: request.contextId, message: request.userMessage }, _a2a: { id } };
      record(msg, { id: nodeId, name: 'A2A in' }, id, 'a2a.receive', 'received');
      send(msg);
    }
    catch (error) { finish(error); }
  });
}
function resolve(msg) {
  const job = pending.get(msg?._a2a?.id);
  if (!job) return false;
  if (msg.error) job.finish(new Error('Fluxo A2A falhou'));
  else job.finish(null, typeof msg.payload === 'string' ? msg.payload : JSON.stringify(msg.payload));
  return true;
}
function lookup(msg) { return pending.get(msg?._a2a?.id); }
function close(nodeId) { for (const job of pending.values()) if (job.nodeId === nodeId) job.finish(new Error('A2A-in encerrado')); }
module.exports = { dispatch, resolve, lookup, close };
