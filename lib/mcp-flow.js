'use strict';
const { randomUUID } = require('node:crypto');
const { record } = require('./agent-log');
const pending = new Map();

function mergeLog(parent, events) {
  if (!Array.isArray(parent) || !Array.isArray(events) || parent === events) return;
  const known = new Set(parent.map(event => event.id).filter(Boolean));
  for (const event of events) if (event?.id && !known.has(event.id)) { parent.push(event); known.add(event.id); }
}
function invoke({ tool, args, signal, context, send, timeoutMs }) {
  const id = randomUUID(), parentLog = context?.agentLog;
  const msg = { payload: args, mcp: { tool: tool.toolName, requestId: id }, _mcp: { id }, agentLog: Array.isArray(parentLog) ? [...parentLog] : [] };
  record(msg, tool, id, 'mcp.tool', 'started', { tool: tool.toolName, ...(context?.parentRunId ? { parentRunId: context.parentRunId } : {}) });
  return new Promise((resolve, reject) => {
    let timer;
    const finish = (error, result, returnedMsg = msg) => {
      if (!pending.has(id)) return;
      pending.delete(id); clearTimeout(timer); signal?.removeEventListener('abort', abort);
      record(returnedMsg, tool, id, 'mcp.tool', error ? 'error' : 'completed', { tool: tool.toolName, ...(context?.parentRunId ? { parentRunId: context.parentRunId } : {}) });
      mergeLog(parentLog, returnedMsg.agentLog);
      if (error) reject(error); else resolve(result);
    };
    const abort = () => finish(new Error('Chamada MCP cancelada'));
    pending.set(id, { finish, nodeId: tool.id });
    timer = setTimeout(() => finish(new Error('Timeout aguardando retorno da ferramenta MCP')), timeoutMs);
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    try { send(msg); } catch (error) { finish(error); }
  });
}
function complete(msg) {
  const item = pending.get(msg?._mcp?.id);
  if (!item) return false;
  if (msg.error) item.finish(new Error('Execução da ferramenta MCP falhou'), undefined, msg);
  else if (msg.payload === undefined) item.finish(new Error('Ferramenta MCP não retornou payload'), undefined, msg);
  else item.finish(null, msg.payload, msg);
  return true;
}
function close(nodeId) { for (const item of pending.values()) if (item.nodeId === nodeId) item.finish(new Error('Ferramenta MCP encerrada')); }
module.exports = { invoke, complete, close };
