'use strict';

const { execute, validateInput } = require('../lib/agent');
const { evaluateGuardrails, GuardrailError, sanitizeGuardrailError } = require('../lib/guardrails');
const { orchestrate } = require('../lib/orchestrator');
const persistentMemory = require('../lib/oracle-agent-memory');
const { classifyStateEvent } = require('../lib/state-semantic-event');
const { lookup: lookupA2A } = require('../lib/a2a-flow');

module.exports = function (RED) {
  function Prompt(config) { RED.nodes.createNode(this, config); this.template = config.template || ''; }
  function Model(config) {
    RED.nodes.createNode(this, config);
    this.endpoint = config.endpoint; this.modelName = config.modelName;
    this.timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 30000;
  }
  function Guardrails(config) {
    RED.nodes.createNode(this, config);
    this.blockedWords = (config.blockedWords || '').split('\n').map(s => s.trim()).filter(Boolean);
    this.maxInputLength = Number(config.maxInputLength) || 0;
    this.maxOutputLength = Number(config.maxOutputLength) || 0;
    for (const key of ['piiInput', 'piiOutput', 'moderationInput', 'moderationOutput', 'injectionInput']) this[key] = config[key] !== false;
    for (const key of ['piiInput', 'piiOutput', 'moderationInput', 'moderationOutput']) this[key + 'Action'] = config[key + 'Action'] || (config[key] === false ? 'allow' : 'block');
    this.piiToolAction = config.piiToolAction || '';
    this.guardrailModel = config.guardrailModel === '_ADD_' ? '' : (config.guardrailModel || '');
    this.guardrailReasoningEffort = config.guardrailReasoningEffort || '';
    this.businessPrompt = config.businessPrompt || '';
  }
  function Memory(config) {
    RED.nodes.createNode(this, config);
    this.maxMessages = Math.max(2, Math.floor((Number(config.maxMessages) || 20) / 2) * 2);
    this.storage = config.storage || 'volatile';
    this.connection = config.connection || '';
  }
  function Agent(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    node.agentDescription = config.agentDescription || '';
    const activeSessions = new Set();
    function guardrailSettings() {
      const guardrails = RED.nodes.getNode(config.guardrails);
      const model = RED.nodes.getNode(guardrails?.guardrailModel || config.model);
      if (!guardrails || !model) throw new GuardrailError('Configure guardrails e o modelo de avaliação', 'GUARDRAIL_UNAVAILABLE');
      return { guardrails, model: { endpoint: model.endpoint, name: model.modelName, timeoutMs: model.timeoutMs, apiKey: model.credentials?.apiKey } };
    }
    node.precheckInput = async function (msg, signal) {
      const { guardrails, model } = guardrailSettings();
      const text = validateInput(msg.payload, guardrails);
      const result = await evaluateGuardrails({ text, stage: 'input', config: guardrails, model, signal });
      msg.payload = result.text;
      return { done: true, usage: result.usage, model: model.name, wholeTextMasked: result.wholeTextMasked === true };
    };
    node.classifyStateInput = async function (text, rule, signal) {
      const { guardrails, model } = guardrailSettings();
      return { ...await classifyStateEvent({ text, rule, model, reasoningEffort: guardrails.guardrailReasoningEffort, signal }), model: model.name };
    };
    node.runAgent = async function (msg, extraTools = [], context = '', precheck = null, parentSignal, trace = () => {}, responseOverride = null, responseFeedback = null) {
        const prompt = RED.nodes.getNode(config.prompt);
        const model = RED.nodes.getNode(config.model);
        const guardrails = RED.nodes.getNode(config.guardrails);
        if (!prompt || !model || !guardrails) throw new Error('Configure prompt, modelo e guardrails');
        const guardrailModel = guardrailSettings().model;
        const memory = config.memory && RED.nodes.getNode(config.memory);
        if (config.memory && !memory) throw new Error('Configuração de memória não encontrada');
        const session = memory ? msg.agentSessionId : null;
        if (memory && (typeof session !== 'string' || !session || session.length > 256)) throw new Error('Informe msg.agentSessionId como texto não vazio de até 256 caracteres');
        const key = memory ? 'agent-session-' + require('crypto').createHash('sha256').update(session).digest('hex') : null;
        if (key && activeSessions.has(key)) throw new Error('Sessão já possui execução em andamento');
        if (key) activeSessions.add(key);
        let result;
        try {
          const tools = [...extraTools];
          if (new Set(tools.map(t => t.name)).size !== tools.length) throw new Error('Nomes de ferramentas duplicados');
          let revision = 0, pool;
          let history = key ? node.context().get(key) || [] : [];
          if (key && memory.storage === 'oracle') {
            const connection = RED.nodes.getNode(memory.connection);
            if (!connection || typeof connection.getPool !== 'function') throw new Error('Conexão Oracle da memória não configurada');
            if (!node.id) throw new Error('Identificador do agente não disponível');
            pool = await connection.getPool();
            const loaded = await persistentMemory.load(pool, node.id, session);
            history = loaded.history.slice(-memory.maxMessages); revision = loaded.revision;
          } else if (key && (memory.storage || 'volatile') !== 'volatile') throw new Error('Armazenamento de memória inválido');
          trace('memory', key ? 'loaded' : 'disabled', { messages: history.length });
          result = await execute({ input: msg.payload, variables: { msg }, prompt,
            model: { endpoint: model.endpoint, name: model.modelName, timeoutMs: model.timeoutMs, apiKey: model.credentials?.apiKey }, guardrails, guardrailModel,
            inputGuardrailDone: precheck?.done === true, precheckUsage: precheck?.usage,
            history, tools, context, parentSignal, trace, outputFeedback: responseFeedback, maxIterations: Math.min(20, Math.max(1, Number(config.maxIterations) || 4)) });
          if (responseOverride) {
            const text = responseOverride();
            if (text !== null) {
              if (guardrails.maxOutputLength > 0 && text.length > guardrails.maxOutputLength) throw new GuardrailError('Guardrail: saída excede o tamanho permitido');
              if ((guardrails.blockedWords || []).some(word => text.toLocaleLowerCase().includes(word.toLocaleLowerCase()))) throw new GuardrailError('Guardrail bloqueou saída por termo configurado');
              const guarded = await evaluateGuardrails({ text, stage: 'output', config: guardrails, model: guardrailModel, signal: parentSignal });
              result.output = guarded.text;
              result.history[result.history.length - 1].content = guarded.text;
              trace('state.response', 'completed', {});
            }
          }
          if (key) {
            const historyToSave = result.history.slice(-memory.maxMessages);
            if (pool) await persistentMemory.save(pool, node.id, session, historyToSave, revision);
            else node.context().set(key, historyToSave);
            trace('memory', 'saved', { messages: historyToSave.length });
          }
        } finally { if (key) activeSessions.delete(key); }
        msg.payload = result.output;
        msg.agent = { usage: result.usage, guardrailsUsage: result.guardrailUsage };
        return msg;
    };
    node.orchestrateAgent = (msg, state) => orchestrate({ RED, node, config, msg, agent: node, state });
    node.on('input', async function (msg, send, done) {
      send = send || node.send.bind(node);
      try {
        const a2a = lookupA2A(msg);
        await node.orchestrateAgent(msg, a2a ? { sessionId: a2a.sessionId, signal: a2a.signal } : {});
        send(msg);
        if (done) done();
      } catch (err) {
        if (err instanceof GuardrailError) {
          const stage = ['input', 'output', 'rag', 'tool_arguments', 'tool_result'].includes(err.guardrailStage) ? err.guardrailStage : 'unknown';
          const agentId = /^[A-Za-z0-9_-]{1,200}$/.test(err.guardrailAgent || '') ? err.guardrailAgent : 'unknown';
          node.warn(`Guardrails: código ${err.code}, etapa ${stage}, agente ${agentId}`);
        }
        sanitizeGuardrailError(msg, err);
        if (err.code === 'MCP_RATE_LIMITED' && msg.req && msg.res) { msg.statusCode = 429; msg.payload = { error: 'mcp_rate_limited' }; }
        if (!(err instanceof GuardrailError) && msg.req && msg.res && !(msg.statusCode >= 400)) {
          msg.statusCode = 500; msg.payload = { error: 'agent_error' };
        }
        if (done) done(err); else node.error(err, msg);
      }
    });
  }
  RED.nodes.registerType('agent-prompt', Prompt);
  RED.nodes.registerType('agent-model', Model, { credentials: { apiKey: { type: 'password' } } });
  RED.nodes.registerType('agent-guardrails', Guardrails);
  RED.nodes.registerType('agent-memory', Memory);
  RED.nodes.registerType('ai-agent', Agent);
};
