'use strict';
const { randomUUID } = require('node:crypto');

// Events intentionally contain operational metadata only: never prompts, payloads,
// tool arguments/results, credentials, raw errors or conversation identifiers.
function record(msg, node, runId, event, status, details = {}) {
  if (!Array.isArray(msg.agentLog)) msg.agentLog = [];
  msg.agentLog.push({ id: randomUUID(), timestamp: new Date().toISOString(), runId, agent: { id: node.id || '', name: node.name || '', ...(node._alias ? { templateId: node._alias } : {}) }, event, status, ...details });
}
function usageInfo(usage) {
  if (!usage || typeof usage !== 'object') return undefined;
  const result = {};
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) if (Number.isFinite(usage[key])) result[key] = usage[key];
  return Object.keys(result).length ? result : undefined;
}
// Never persist exception messages: they can include prompts, credentials or tool data.
function errorCode(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  if (/^(?:GUARDRAIL_BLOCKED|GUARDRAIL_UNAVAILABLE|MCP_RATE_LIMITED|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ORA-\d{1,6}|NJS-\d{1,6}|DPI-\d{1,6}|DPY-\d{1,6})$/.test(code)) return code;
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/^Ferramenta .+ indisponível no estado /.test(message)) return 'STATE_TOOL_NOT_ALLOWED';
  if (/^Máquina de estados:/.test(message)) return 'STATE_TRANSITION_REJECTED';
  if (message === 'Limite de iterações do agente atingido') return 'AGENT_ITERATION_LIMIT';
  if (message === 'Sessão já possui execução em andamento') return 'SESSION_BUSY';
  if (error?.name === 'AbortError') return 'ABORTED';
  return 'ERROR';
}
module.exports = { record, usageInfo, errorCode };
