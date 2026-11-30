'use strict';
const { connectMcp } = require('./mcp-client');
const { makeA2ATool } = require('./a2a-client');
const { randomUUID, createHash } = require('node:crypto');
const { record, usageInfo, errorCode } = require('./agent-log');
const machine = require('./agent-state-machine');
const persistedState = require('./oracle-agent-state');
const { executionContext, executionToken } = require('./agenteze');

const activeStateSessions = new WeakMap();

function parseIds(value, label, limit = 10) {
  let ids;
  try { ids = JSON.parse(value || '[]'); } catch { throw new Error(`Lista de ${label} inválida`); }
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length || ids.length > limit) throw new Error(`Lista de ${label} inválida`);
  return ids;
}

// Node-RED prefixes subflow instance nodes, but JSON arrays of IDs are not remapped.
function resolveNode(RED, node, id) {
  if (node._alias && node.z) {
    const local = RED.nodes.getNode(node.z + '-' + id);
    if (local) return local;
  }
  return RED.nodes.getNode(id);
}

async function orchestrate({ RED, node, config, msg, agent, state = {} }) {
  const sessions = [], availableMcpTools = [];
  const mcpConnections = state.mcpConnections || new Map();
  const ownsMcpConnections = !state.mcpConnections;
  let completed = false, stateLocks, stateLockKey;
  const runId = randomUUID(), started = Date.now();
  const trace = (event, status, details) => record(msg, node, runId, event, status, details);
  trace.runId = runId;
  // Contexto de execução Agenteze: um por execução raiz, compartilhado com os agentes filhos.
  const execution = state.execution || executionContext({ runId, agentKey: node._alias || node.id });
  trace('harness', 'started', state.parentRunId ? { parentRunId: state.parentRunId } : {});
  try {
    const stack = state.stack || [];
    const currentId = agent?.id || node.id;
    if (currentId && stack.includes(currentId)) throw new Error('Ciclo de delegação entre agentes detectado');
    if (stack.length >= 4) throw new Error('Profundidade máxima de delegação entre agentes atingida');
    const nextStack = currentId ? [...stack, currentId] : stack;
    const budget = state.budget || { remaining: 20 };
    if (state.signal?.aborted) throw new Error('Delegação cancelada');
    const sessionMode = config.sessionMode || 'passthrough';
    if (state.sessionId) {
      msg.agentSessionId = state.sessionId;
    } else if (sessionMode !== 'passthrough') {
      let sessionId;
      if (sessionMode === 'http-header') {
        const header = (config.sessionHeader || 'x-session-id').toLowerCase();
        sessionId = msg.req?.headers?.[header];
      } else if (sessionMode === 'msg-property') {
        sessionId = RED.util.getMessageProperty(msg, config.sessionProperty || 'sessionId');
      } else throw new Error('Origem de sessão inválida');
      if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(sessionId)) {
        if (msg.req && msg.res) {
          msg.statusCode = 400;
          msg.payload = { error: 'Identificador de sessão obrigatório: use 32 a 128 caracteres alfanuméricos, hífen ou sublinhado' };
        }
        throw new Error('Identificador de sessão inválido');
      }
      msg.agentSessionId = sessionId;
    }
    trace('session', 'resolved', { mode: state.sessionId ? 'a2a-context' : sessionMode });
    if (!agent || typeof agent.runAgent !== 'function') throw new Error('Selecione um node de agente válido');
    let precheck;
    const precheckStarted = Date.now(), originalInput = msg.payload;
    try {
      precheck = typeof agent.precheckInput === 'function' ? await agent.precheckInput(msg, state.signal) : null;
      trace('guardrails.input', precheck ? 'passed' : 'skipped', { durationMs: Date.now() - precheckStarted, masked: typeof originalInput === 'string' && originalInput !== msg.payload, ...(precheck?.wholeTextMasked ? { wholeTextMasked: true } : {}), ...(usageInfo(precheck?.usage) ? { usage: usageInfo(precheck.usage), ...(precheck.model ? { model: precheck.model } : {}) } : {}) });
    } catch (error) { if (error.name === 'GuardrailError' && !error.guardrailStage) error.guardrailStage = 'input'; trace('guardrails.input', error.code === 'GUARDRAIL_BLOCKED' ? 'blocked' : 'error', { durationMs: Date.now() - precheckStarted, code: error.code || 'ERROR' }); throw error; }
    let shared = state.sharedState;
    if (!shared && config.stateMachine && config.stateMachine.trim()) {
      const definition = machine.parseMachine(config.stateMachine);
      const session = msg.agentSessionId;
      if (typeof session !== 'string' || !session || session.length > 256) throw new Error('Máquina de estados requer sessão válida');
      stateLocks = activeStateSessions.get(node);
      if (!stateLocks) { stateLocks = new Set(); activeStateSessions.set(node, stateLocks); }
      stateLockKey = require('node:crypto').createHash('sha256').update(session).digest('hex');
      if (stateLocks.has(stateLockKey)) { stateLockKey = undefined; throw new Error('Sessão já possui execução em andamento'); }
      stateLocks.add(stateLockKey);
      const memory = config.memory && RED.nodes.getNode(config.memory);
      if (!memory) throw new Error('Máquina de estados requer memória configurada');
      let pool, revision = 0;
      const key = 'agent-state-' + require('node:crypto').createHash('sha256').update(session).digest('hex');
      let current;
      if (memory.storage === 'oracle') {
        const connection = RED.nodes.getNode(memory.connection);
        if (!connection || typeof connection.getPool !== 'function') throw new Error('Conexão Oracle da memória não configurada');
        pool = await connection.getPool();
        const saved = await persistedState.load(pool, node.id, session);
        current = saved.state; revision = saved.revision;
      } else current = node.context().get(key);
      shared = { definition, current: current || { status: definition.initial, data: {} }, checkpoint: async function () {
        if (pool) revision = await persistedState.save(pool, node.id, session, this.current, revision);
        else node.context().set(key, this.current);
      } };
      // A persisted initial state makes concurrent creation fail before model/tool effects.
      if (!current) await shared.checkpoint();
      const expiry = machine.expiredEvent(definition, shared.current);
      if (expiry) {
        shared.current = machine.apply(definition, shared.current, expiry.event, 'system');
        await shared.checkpoint();
        trace('state.transition', 'completed', { reason: expiry.event, mode: 'system' });
      }
      const recovery = machine.recoveryEvent(definition, shared.current);
      if (recovery) {
        shared.current = machine.apply(definition, shared.current, recovery.event, 'system');
        await shared.checkpoint();
        trace('state.transition', 'completed', { reason: recovery.event, mode: 'system' });
      }
      let flowEvent = msg.agentStateEvent !== undefined ? msg.agentStateEvent : machine.inputEvent(definition, shared.current.status, msg.payload);
      let inputMethod = msg.agentStateEvent !== undefined ? 'explicit' : 'literal';
      const semanticRule = definition.semanticEvents.find(r => r.state === shared.current.status);
      if ((flowEvent === null || flowEvent === undefined) && semanticRule) {
        const started = Date.now();
        const classification = typeof agent.classifyStateInput === 'function' ? await agent.classifyStateInput(msg.payload, semanticRule, state.signal) : { event: null };
        trace('state.classification', classification.event ? 'recognized' : 'unclear', { durationMs: Date.now() - started, ...(classification.event ? { reason: classification.event } : {}), ...(usageInfo(classification.usage) ? { usage: usageInfo(classification.usage), ...(classification.model ? { model: classification.model } : {}) } : {}) });
        if (!classification.event) {
          msg.agentState = structuredClone(shared.current);
          msg.payload = 'Não consegui identificar sua resposta. Você confirma ou não?';
          trace('state', 'awaiting_confirmation', { reason: shared.current.status });
          completed = true;
          return msg;
        }
        flowEvent = { event: classification.event };
        inputMethod = 'semantic';
      }
      if (flowEvent !== null && flowEvent !== undefined) {
        const e = flowEvent;
        if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error('Evento de estado inválido');
        shared.current = machine.apply(definition, shared.current, e.event, 'flow', e.data);
        shared.current.lastInputMethod = inputMethod;
        await shared.checkpoint();
        trace('state.transition', 'completed', { reason: e.event, mode: inputMethod });
      }
      trace('state', 'loaded', { reason: shared.current.status });
    }
    let context = '';
    if (config.rag) {
      const rag = RED.nodes.getNode(config.rag);
      if (!rag || rag.type !== 'agent-rag-search' || typeof rag.runRag !== 'function') throw new Error('Selecione um node RAG search válido');
      const ragStarted = Date.now(); trace('rag.search', 'started', { nodeId: rag.id || config.rag });
      try { await rag.runRag(msg, execution); } catch (error) { trace('rag.search', 'error', { durationMs: Date.now() - ragStarted }); throw error; }
      trace('rag.search', 'completed', { durationMs: Date.now() - ragStarted, documents: msg.rag.documents.length });
      context = JSON.stringify(rag.description ? { descricao_da_fonte: rag.description, documentos: msg.rag.documents } : msg.rag.documents);
    } else trace('rag.search', 'skipped');
    const ids = parseIds(config.servers, 'servidores MCP');
    for (const id of ids) {
      const server = resolveNode(RED, node, id);
      if (!server || !['mcp-server', 'local-mcp-server'].includes(server.type)) throw new Error('Servidor MCP configurado não encontrado');
      const mcpStarted = Date.now(); trace('mcp.connect', 'started', { nodeId: server.id || id });
      try {
        let session, reused = false;
        if (server.type === 'local-mcp-server') session = { tools: server.getTools(), close: async () => {} };
        else {
          let target = server;
          if (server.agenteze) {
            const project = resolveNode(RED, node, server.agenteze);
            if (!project || project.type !== 'agenteze-project' || !server.upstream) throw new Error('Configure projeto e destino Agenteze no servidor MCP');
            const issued = await executionToken(project, execution, { audience: 'mcp:' + server.upstream, node: node.id });
            target = { endpoint: issued.endpoint, allowedTools: server.allowedTools, credentials: { token: issued.token } };
          }
          const key = createHash('sha256').update(JSON.stringify([target.endpoint, target.credentials?.token || ''])).digest('hex');
          const existing = mcpConnections.get(key);
          if (existing) { session = { tools: existing.selectTools(server), close: async () => {} }; reused = true; }
          else {
            session = await connectMcp(target);
            if (typeof session.selectTools === 'function') mcpConnections.set(key, session);
            else sessions.push(session);
          }
        }
        if (server.type === 'local-mcp-server') sessions.push(session);
        availableMcpTools.push(...session.tools);
        trace('mcp.connect', 'completed', { nodeId: server.id || id, durationMs: Date.now() - mcpStarted, tools: session.tools.map(tool => tool.name), ...(reused ? { mode: 'reused' } : {}) });
      } catch (error) { trace('mcp.connect', 'error', { nodeId: server.id || id, durationMs: Date.now() - mcpStarted, ...(error.code === 'MCP_RATE_LIMITED' ? { code: error.code, httpStatus: 429 } : {}) }); throw error; }
    }
    if (shared) {
      const stateContext = JSON.stringify({ estado_compartilhado: shared.current });
      context = context ? JSON.stringify({ rag: JSON.parse(context), estado_compartilhado: shared.current }) : stateContext;
    }
    const agentIds = new Set(parseIds(config.a2aAgents, 'agentes A2A', 20));
    if (agentIds.size > 20) throw new Error('Limite de agentes A2A excedido');
    const a2aTools = [];
    for (const id of agentIds) {
      const target = resolveNode(RED, node, id);
      if (!target) throw new Error('Agente A2A configurado não encontrado');
      trace('a2a.available', 'registered', { nodeId: target.id || id, kind: target.type === 'remote-agent' ? 'remote' : 'local' });
      if (target.type === 'remote-agent') {
        const tool = makeA2ATool(target);
        const invoke = tool.invoke;
        tool.invoke = async (args, signal) => { if (budget.remaining-- <= 0) throw new Error('Limite de delegações A2A atingido'); return invoke(args, signal); };
        a2aTools.push(tool);
      } else if (target.type === 'ai-agent' && typeof target.orchestrateAgent === 'function') {
        if (nextStack.includes(target.id)) throw new Error('Ciclo de delegação entre agentes detectado');
        a2aTools.push({ name: 'local_' + id.replace(/[^A-Za-z0-9_-]/g, '_'), description: target.agentDescription || target.name || 'Delegar uma tarefa a um agente local.',
          parameters: { type: 'object', properties: { message: { type: 'string', description: 'Tarefa ou pergunta para o agente.' } }, required: ['message'], additionalProperties: false },
          invoke: async (args, signal) => {
            if (!args || typeof args.message !== 'string' || !args.message.trim() || args.message.length > 4000) throw new Error('Mensagem A2A deve conter de 1 a 4000 caracteres');
            if (budget.remaining-- <= 0) throw new Error('Limite de delegações A2A atingido');
            const child = { ...msg, payload: args.message };
            await target.orchestrateAgent(child, { stack: nextStack, budget, signal, sessionId: state.sessionId, parentRunId: runId, sharedState: shared, mcpConnections, execution });
            return shared ? JSON.stringify({ resposta: child.payload, estado_compartilhado: shared.current }) : child.payload;
          } });
      } else throw new Error('A seleção A2A aceita apenas Agent local ou Remote agent');
    }
    if (shared) a2aTools.push({ name: 'agent_state_transition', description: 'Solicita transição de estado. Eventos reservados ao fluxo, ferramentas ou sistema não podem ser acionados. Para cada evento de agente, use somente os campos de data indicados; nunca envie campos gerados pelo runtime: ' + shared.definition.transitions.filter(t => t.source === 'agent').map(t => `${t.from} --${t.event}--> ${t.to}: data ${t.dataKeys ? t.dataKeys.join(', ') || '(vazio)' : '(livre)'}`).join('; '), parameters: { type: 'object', properties: { event: { type: 'string' }, data: { type: 'object' } }, required: ['event'], additionalProperties: false }, invoke: async args => {
      shared.current = machine.apply(shared.definition, shared.current, args?.event, 'agent', args?.data);
      await shared.checkpoint();
      shared.lastResponseEventThisRun = args.event;
      trace('state.transition', 'completed', { reason: args.event, mode: 'agent' });
      return shared.current;
    } });
    let tools = [...availableMcpTools, ...a2aTools];
    if (shared && Object.keys(shared.definition.allowedTools).length) tools = tools.map(tool => {
      if (tool.name === 'agent_state_transition') return tool;
      const invoke = tool.invoke;
      return { ...tool, invoke: async (...args) => {
        const permitted = shared.definition.allowedTools[shared.current.status] || [];
        if (!permitted.includes(tool.name)) throw new machine.StateToolRejection('tool_not_allowed', { state: shared.current.status });
        machine.checkTool(shared.definition, shared.current, tool.name, args[0]);
        const result = await invoke(...args);
        const event = machine.toolEvent(shared.definition, shared.current, tool.name, result);
        if (event) {
          shared.current = machine.apply(shared.definition, shared.current, event.event, 'tool', event.data);
          await shared.checkpoint();
          shared.lastResponseEventThisRun = event.event;
          trace('state.transition', 'completed', { reason: event.event, mode: 'tool' });
        }
        return result;
      } };
    });
    const responseOverride = shared && !state.parentRunId ? () => machine.responseForEvent(shared.definition, shared.current, shared.lastResponseEventThisRun) : null;
    const responseFeedback = shared && !state.parentRunId ? text => machine.responseForEvent(shared.definition, shared.current, shared.lastResponseEventThisRun) !== null ? null : machine.responseFeedback(shared.definition, shared.current, text) : null;
    await agent.runAgent(msg, tools, context, precheck, state.signal, trace, responseOverride, responseFeedback);
    if (shared) msg.agentState = structuredClone(shared.current);
    completed = true;
    return msg;
  } catch (error) {
    if (error.name === 'GuardrailError' && !error.guardrailAgent) error.guardrailAgent = node._alias || node.id;
    trace('harness', 'error', { durationMs: Date.now() - started, code: errorCode(error) });
    throw error;
  } finally {
    if (stateLocks && stateLockKey) stateLocks.delete(stateLockKey);
    for (const session of sessions.reverse()) {
      try { await session.close(); trace('mcp.disconnect', 'completed'); } catch { trace('mcp.disconnect', 'error'); node.warn('Falha ao encerrar sessão MCP'); }
    }
    if (ownsMcpConnections) for (const session of mcpConnections.values()) {
      try { await session.close(); trace('mcp.disconnect', 'completed'); } catch { trace('mcp.disconnect', 'error'); node.warn('Falha ao encerrar sessão MCP'); }
    }
    if (completed) trace('harness', 'completed', { durationMs: Date.now() - started });
  }
}
module.exports = { orchestrate };
