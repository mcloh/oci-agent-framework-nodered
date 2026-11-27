'use strict';
const { createHash } = require('node:crypto');
const Ajv = require('ajv');
const schema = require('../schemas/agent-logs.schema.json');
const ajv = new Ajv({ allErrors: true, strict: true });
ajv.addFormat('date-time', { type: 'string', validate: value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) });
const validate = ajv.compile(schema);
const fields = ['id','timestamp','runId','parentRunId','event','status','nodeId','tool','tools','model','mode','kind','code','category','reason','durationMs','iteration','maxIterations','httpStatus','documents','messages','masked','wholeTextMasked'];
const usageFields = ['prompt_tokens','completion_tokens','total_tokens'];

function pick(source, keys) {
  const target = {};
  for (const key of keys) if (source[key] !== undefined) target[key] = source[key];
  return target;
}
function buildTrace(msg) {
  if (!Array.isArray(msg.agentLog) || !msg.agentLog.length || msg.agentLog.length > 2000) throw new Error('msg.agentLog deve conter entre 1 e 2000 eventos');
  const events = msg.agentLog.map(event => {
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new Error('Evento de log inválido');
    const safe = pick(event, fields);
    if (event.agent && typeof event.agent === 'object') safe.agent = pick(event.agent, ['id', 'name', 'templateId']);
    if (event.usage && typeof event.usage === 'object') safe.usage = pick(event.usage, usageFields);
    return safe;
  });
  const root = events.find(e => e.event === 'harness' && e.status === 'started' && !e.parentRunId) || events[0];
  const terminal = [...events].reverse().find(e => e.runId === root.runId && e.event === 'harness' && ['completed','error'].includes(e.status));
  const status = terminal?.status === 'completed' ? 'completed' : terminal?.status === 'error' ? (events.some(e => e.status === 'blocked') ? 'blocked' : 'error') : 'unknown';
  const doc = { _id: root.runId, schemaVersion: 1, traceId: root.runId, startedAt: events[0].timestamp,
    endedAt: events[events.length - 1].timestamp, status, source: msg.a2a ? 'a2a' : msg.mcp ? 'mcp' : msg.req ? 'http' : 'node-red', events };
  if (root.agent) doc.agent = root.agent;
  if (typeof msg._msgid === 'string') doc.messageId = msg._msgid;
  const session = typeof msg.a2a?.contextId === 'string' && msg.a2a.contextId ? msg.a2a.contextId : msg.agentSessionId;
  if (typeof session === 'string' && session) doc.sessionHash = createHash('sha256').update(session).digest('hex');
  if (msg.agentLogScope !== undefined) {
    if (!msg.agentLogScope || typeof msg.agentLogScope !== 'object' || Array.isArray(msg.agentLogScope)) throw new Error('msg.agentLogScope deve ser um objeto');
    doc.scope = pick(msg.agentLogScope, ['client', 'project', 'environment']);
  }
  const usage = {};
  for (const event of events) for (const key of usageFields) if (Number.isFinite(event.usage?.[key])) usage[key] = (usage[key] || 0) + event.usage[key];
  if (Object.keys(usage).length) doc.usage = usage;
  if (!validate(doc)) throw new Error('msg.agentLog não corresponde ao schema de logs');
  if (Buffer.byteLength(JSON.stringify(doc), 'utf8') > 2 * 1024 * 1024) throw new Error('Log excede o limite de 2 MB');
  return doc;
}
function parseQuery(input) {
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('msg.logQuery deve ser um objeto');
  const allowed = ['from','to','agentId','sessionId','status','traceId','client','project','limit'];
  if (Object.keys(input).some(key => !allowed.includes(key))) throw new Error('Filtro de log não suportado');
  const result = {};
  for (const key of allowed.filter(k => k !== 'limit')) {
    if (input[key] === undefined || input[key] === null || input[key] === '') continue;
    if (typeof input[key] !== 'string' || input[key].length > 256) throw new Error('Filtro de log inválido');
    result[key] = input[key];
  }
  for (const key of ['from','to']) if (result[key]) {
    const date = new Date(result[key]); if (!Number.isFinite(date.getTime())) throw new Error('Timestamp inválido');
    result[key] = date.toISOString();
  }
  if (result.from && result.to && result.from > result.to) throw new Error('Período inválido');
  if (result.status && !['completed','error','blocked','unknown'].includes(result.status)) throw new Error('Status inválido');
  const limit = input.limit === undefined ? 50 : Number(input.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('Limite deve estar entre 1 e 200');
  result.limit = limit;
  return result;
}
const UPSERT = `MERGE INTO agent_log_traces t USING (SELECT :traceId AS trace_id FROM dual) s ON (t.trace_id = s.trace_id)
WHEN MATCHED THEN UPDATE SET t.started_at=:startedAt, t.ended_at=:endedAt, t.agent_id=:agentId, t.session_hash=:sessionHash, t.status=:status, t.source=:source, t.client_name=:clientName, t.project_name=:projectName, t.document=:document
WHEN NOT MATCHED THEN INSERT (trace_id,started_at,ended_at,agent_id,session_hash,status,source,client_name,project_name,document)
VALUES (s.trace_id,:startedAt,:endedAt,:agentId,:sessionHash,:status,:source,:clientName,:projectName,:document)`;
const QUERY = `SELECT get_agent_logs(:fromDate,:toDate,:agentId,:sessionId,:status,:traceId,:clientName,:projectName,:rowLimit) AS LOGS FROM dual`;
async function save(pool, driver, msg) {
  const doc = buildTrace(msg); const connection = await pool.getConnection();
  try {
    await connection.execute(UPSERT, { traceId: doc.traceId, startedAt: doc.startedAt, endedAt: doc.endedAt,
      agentId: doc.agent?.id || null, sessionHash: doc.sessionHash || null, status: doc.status, source: doc.source,
      clientName: doc.scope?.client || null, projectName: doc.scope?.project || null,
      document: { val: doc, type: driver.DB_TYPE_JSON } }, { autoCommit: true });
    return { traceId: doc.traceId, events: doc.events.length, status: doc.status };
  } finally { await connection.close(); }
}
async function query(pool, driver, input) {
  const q = parseQuery(input), connection = await pool.getConnection();
  try {
    const response = await connection.execute(QUERY, { fromDate: q.from || null, toDate: q.to || null, agentId: q.agentId || null,
      sessionId: q.sessionId || null, status: q.status || null, traceId: q.traceId || null, clientName: q.client || null,
      projectName: q.project || null, rowLimit: q.limit }, { fetchInfo: { LOGS: { type: driver.STRING } } });
    const value = response.rows?.[0]?.[0];
    const documents = JSON.parse(value || '[]');
    if (!Array.isArray(documents)) throw new Error('Função Oracle retornou JSON inválido');
    return documents;
  } finally { await connection.close(); }
}
module.exports = { buildTrace, parseQuery, save, query, UPSERT, QUERY };
