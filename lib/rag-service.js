'use strict';

async function callRag({ baseUrl, apiKey, bearer, operation, payload, timeoutMs = 30000, fetchImpl = fetch }) {
  if (!['search', 'ingest'].includes(operation)) throw new Error('Operação RAG inválida');
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('URL RAG deve usar HTTPS, sem credenciais, query ou fragmento');
  if (!apiKey && !bearer) throw new Error('Configure o token da API RAG');
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + operation;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : { 'X-API-Key': apiKey }) }, body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(`API RAG retornou HTTP ${response.status}`);
    return await response.json();
  } finally { clearTimeout(timer); }
}
function scope(msg) {
  if (typeof msg.client !== 'string' || !msg.client.trim() || typeof msg.project !== 'string' || !msg.project.trim()) throw new Error('Informe msg.client e msg.project');
  return { client: msg.client, project: msg.project };
}
module.exports = { callRag, scope };
