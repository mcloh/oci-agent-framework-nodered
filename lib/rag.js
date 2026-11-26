'use strict';

function identifier(value) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(value || '')) throw new Error('Nome de tabela inválido');
  return value;
}
function validateVector(vector) {
  if (!Array.isArray(vector) || !vector.length || vector.length > 65535 || !vector.every(Number.isFinite)) throw new Error('Embedding inválido');
  return vector;
}
async function embed({ endpoint, model, apiKey, input, timeoutMs = 30000, fetchImpl = fetch }) {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Endpoint deve usar HTTP ou HTTPS');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, input }) });
    if (!response.ok) throw new Error(`Embeddings retornou HTTP ${response.status}`);
    const body = await response.json();
    return validateVector(body.data?.[0]?.embedding);
  } finally { clearTimeout(timer); }
}
async function search({ driver, connection, table, vector, limit, tenant }) {
  identifier(table); validateVector(vector);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Limite deve estar entre 1 e 100');
  if (typeof tenant !== 'string' || !tenant || tenant.length > 256) throw new Error('Informe um tenant válido');
  if (driver === 'pgvector') {
    const sql = `SELECT id, content, metadata, embedding <=> $1::vector AS distance FROM ${table} WHERE tenant_id = $2 ORDER BY embedding <=> $1::vector LIMIT $3`;
    const result = await connection.query(sql, [JSON.stringify(vector), tenant, limit]);
    return result.rows;
  }
  if (driver === 'oracle') {
    const sql = `SELECT id, content, metadata, VECTOR_DISTANCE(embedding, TO_VECTOR(:embedding), COSINE) AS distance FROM ${table} WHERE tenant_id = :tenant ORDER BY VECTOR_DISTANCE(embedding, TO_VECTOR(:embedding), COSINE) FETCH FIRST :limit ROWS ONLY`;
    const result = await connection.execute(sql, { embedding: JSON.stringify(vector), tenant, limit });
    return Promise.all(result.rows.map(async row => ({ id: row[0], content: row[1]?.getData ? await row[1].getData() : row[1], metadata: row[2]?.getData ? await row[2].getData() : row[2], distance: row[3] })));
  }
  throw new Error('Banco vetorial não suportado');
}
module.exports = { embed, search, validateVector };
