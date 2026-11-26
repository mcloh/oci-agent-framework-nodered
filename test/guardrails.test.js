'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateGuardrails, GuardrailError, sanitizeGuardrailError } = require('../lib/guardrails');
const { execute } = require('../lib/agent');
const model = { endpoint: 'https://model.example/v1/chat/completions', name: 'guard', timeoutMs: 1000 };
const guardrails = { piiInput: true, piiOutput: true, moderationInput: true, moderationOutput: true, injectionInput: true, blockedWords: [] };
const response = (verdict, usage) => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage }) });

test('protege entrada e saída, aplicando somente categorias ativas', async () => {
  const config = { ...guardrails, piiInput: false };
  await assert.rejects(evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => response({ pii: true, moderation: false, injection: true }) }), /injection/);
  assert.deepEqual(await evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => response({ pii: true, moderation: false, injection: false }, { total_tokens: 10 }) }), { total_tokens: 10 });
  await assert.rejects(evaluateGuardrails({ text: 'abc', stage: 'output', config, model, fetchImpl: async () => response({ pii: true, moderation: false }) }), /pii/);
});

test('regras de negócio e falhas da avaliação bloqueiam a execução', async () => {
  const config = { businessPrompt: 'Bloquear descontos', piiInput: false };
  await assert.rejects(evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => response({ business: true }) }), /business/);
  await assert.rejects(evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => response({ business: 'false' }) }), /incompleto/);
  await assert.rejects(evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => ({ ok: false, status: 503 }) }), /HTTP 503/);
});

test('o agente não executa o modelo quando a entrada é bloqueada', async () => {
  let calls = 0;
  await assert.rejects(execute({ input: 'dado', variables: {}, prompt: { template: 'teste' }, model, guardrails,
    fetchImpl: async () => { calls++; return response({ pii: true, moderation: false, injection: false }); } }), /pii/);
  assert.equal(calls, 1);
});

test('o agente não entrega resposta reprovada pelos guardrails', async () => {
  let calls = 0;
  const result = execute({ input: 'olá', variables: {}, prompt: { template: 'teste' }, model, guardrails,
    fetchImpl: async () => { calls++; if (calls === 1) return response({ pii: false, moderation: false, injection: false }); if (calls === 2) return response('resposta'); return response({ pii: false, moderation: true }); } });
  await assert.rejects(result, /moderação|moderation/); assert.equal(calls, 3);
});

test('guardrail de saída bloqueia argumentos antes da invocação de ferramenta', async () => {
  let calls = 0; let invoked = false;
  const promise = execute({ input: 'olá', variables: {}, prompt: { template: 'teste' }, model, guardrails,
    tools: [{ name: 'externa', description: '', parameters: { type: 'object' }, invoke: async () => { invoked = true; } }],
    fetchImpl: async () => { calls++; if (calls === 1) return response({ pii: false, moderation: false, injection: false });
      if (calls === 2) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: '1', type: 'function', function: { name: 'externa', arguments: '{"email":"teste@example.com"}' } }] } }] }) };
      return response({ pii: true, moderation: false }); } });
  await assert.rejects(promise, /pii/); assert.equal(invoked, false);
});

test('erros do guardrail não devolvem payload sensível pelo Catch HTTP', () => {
  const msg = { payload: 'dado sensível', req: {}, res: {} };
  sanitizeGuardrailError(msg, new GuardrailError('bloqueado'));
  assert.equal(msg.statusCode, 403); assert.deepEqual(msg.payload, { error: 'guardrail_blocked' });
  sanitizeGuardrailError(msg, new GuardrailError('indisponível', 'GUARDRAIL_UNAVAILABLE'));
  assert.equal(msg.statusCode, 503); assert.deepEqual(msg.payload, { error: 'guardrail_unavailable' });
});

test('PII comum é bloqueada antes da chamada ao classificador quando a opção está ativa', async () => {
  for (const text of ['teste@example.com', 'CPF 123.456.789-09', 'telefone +5521988887777']) {
    await assert.rejects(evaluateGuardrails({ text, stage: 'input', config: guardrails, model, fetchImpl: async () => assert.fail('não deve consultar modelo') }), /pii/);
  }
});
