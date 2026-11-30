'use strict';
// Cliente do contrato Console ↔ runtime v1 (Agenteze). A credencial do runtime nunca sai do
// config node; o escopo (cliente/projeto) é decidido pela Console a partir dela.
const POLICY_REASONS = new Set(['tool_not_allowed', 'invalid_arguments', 'budget_exhausted']);

class PolicyRejection extends Error {
  constructor(reason) {
    super('Chamada negada pela política do projeto');
    this.name = 'PolicyRejection';
    this.reason = POLICY_REASONS.has(reason) ? reason : 'policy_denied';
  }
}

function consoleBase(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('URL da Console Agenteze inválida'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) throw new Error('A URL da Console deve ser https://host, sem caminho, credenciais, query ou fragmento');
  return url.origin;
}

async function post(project, path, body, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const token = project.credentials?.token;
  if (!token || token.length < 32) throw new Error('Configure a credencial do runtime Agenteze');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(consoleBase(project.consoleUrl) + path, { method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    let data = null;
    try { data = await response.json(); } catch { /* corpo vazio ou inválido */ }
    if (!response.ok) {
      const error = new Error(`Console Agenteze recusou a requisição (HTTP ${response.status})`);
      error.code = response.status === 401 || response.status === 403 ? 'AGENTEZE_DENIED' : 'AGENTEZE_UNAVAILABLE';
      throw error;
    }
    return data;
  } finally { clearTimeout(timer); }
}

// Um token por (execução raiz, destino), reutilizado pelos agentes filhos da mesma execução.
function executionContext({ runId, agentKey }) {
  return { runId, agentKey, tokens: new Map() };
}

async function executionToken(project, execution, { audience, node }, options) {
  if (!execution) throw new Error('Contexto de execução Agenteze ausente');
  const key = `${project.id}|${audience}`;
  const cached = execution.tokens.get(key);
  if (cached instanceof Promise) return cached;
  if (cached && Date.parse(cached.expires_at) - Date.now() > 15000) return cached;
  const pending = post(project, '/api/runtime/v1/executions', { run: execution.runId, audience,
    ...(execution.agentKey ? { agent: execution.agentKey } : {}), ...(node ? { node } : {}) }, options);
  execution.tokens.set(key, pending);
  try {
    const issued = await pending;
    if (!issued || typeof issued.token !== 'string' || typeof issued.endpoint !== 'string') throw new Error('Resposta de token de execução inválida');
    execution.tokens.set(key, issued);
    return issued;
  } catch (error) { execution.tokens.delete(key); throw error; }
}

async function sendTrace(project, document, options) {
  return post(project, '/api/runtime/v1/traces', document, { timeoutMs: 15000, ...options });
}

function policyError(error) {
  // O proxy MCP da Console devolve -32003 com data.reason; o SDK expõe code e data.
  if (error?.code === -32003) return new PolicyRejection(error?.data?.reason);
  return null;
}

module.exports = { PolicyRejection, consoleBase, executionContext, executionToken, sendTrace, policyError };
