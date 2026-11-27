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
module.exports = { record, usageInfo };
