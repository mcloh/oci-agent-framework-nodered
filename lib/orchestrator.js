'use strict';
const { connectMcp } = require('./mcp-client');
const { makeA2ATool } = require('./a2a-client');

function parseIds(value, label, limit = 10) {
  let ids;
  try { ids = JSON.parse(value || '[]'); } catch { throw new Error(`Lista de ${label} inválida`); }
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length || ids.length > limit) throw new Error(`Lista de ${label} inválida`);
  return ids;
}

async function orchestrate({ RED, node, config, msg, agent, state = {} }) {
  const sessions = [];
  try {
    const stack = state.stack || [];
    const currentId = agent?.id || node.id;
    if (currentId && stack.includes(currentId)) throw new Error('Ciclo de delegação entre agentes detectado');
    if (stack.length >= 4) throw new Error('Profundidade máxima de delegação entre agentes atingida');
    const nextStack = currentId ? [...stack, currentId] : stack;
    const budget = state.budget || { remaining: 20 };
    if (state.signal?.aborted) throw new Error('Delegação cancelada');
    const sessionMode = config.sessionMode || 'passthrough';
    if (sessionMode !== 'passthrough') {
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
    if (!agent || typeof agent.runAgent !== 'function') throw new Error('Selecione um node de agente válido');
    const precheck = typeof agent.precheckInput === 'function' ? await agent.precheckInput(msg, state.signal) : null;
    let context = '';
    if (config.rag) {
      const rag = RED.nodes.getNode(config.rag);
      if (!rag || rag.type !== 'agent-rag-search' || typeof rag.runRag !== 'function') throw new Error('Selecione um node RAG search válido');
      await rag.runRag(msg);
      context = JSON.stringify(msg.rag.documents);
    }
    const ids = parseIds(config.servers, 'servidores MCP');
    for (const id of ids) {
      const server = RED.nodes.getNode(id);
      if (!server || server.type !== 'mcp-server') throw new Error('Servidor MCP configurado não encontrado');
      sessions.push(await connectMcp(server));
    }
    const agentIds = new Set(parseIds(config.a2aAgents, 'agentes A2A', 20));
    // Compatibilidade de execução para fluxos criados com gateways anteriores.
    for (const gatewayId of parseIds(config.a2aGateways, 'gateways A2A')) {
      const gateway = RED.nodes.getNode(gatewayId);
      if (!gateway || gateway.type !== 'a2a-gateway') throw new Error('Gateway A2A configurado não encontrado');
      for (const id of parseIds(gateway.agents, 'agentes do gateway')) agentIds.add(id);
    }
    if (agentIds.size > 20) throw new Error('Limite de agentes A2A excedido');
    const a2aTools = [];
    for (const id of agentIds) {
      const target = RED.nodes.getNode(id);
      if (!target) throw new Error('Agente A2A configurado não encontrado');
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
            await target.orchestrateAgent(child, { stack: nextStack, budget, signal });
            return child.payload;
          } });
      } else throw new Error('A seleção A2A aceita apenas Agent local ou Remote agent');
    }
    await agent.runAgent(msg, [...sessions.flatMap(s => s.tools), ...a2aTools], context, precheck, state.signal);
    return msg;
  } finally {
    for (const session of sessions.reverse()) {
      try { await session.close(); } catch { node.warn('Falha ao encerrar sessão MCP'); }
    }
  }
}
module.exports = { orchestrate };
