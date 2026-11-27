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
  assert.deepEqual(await evaluateGuardrails({ text: 'abc', stage: 'input', config, model, fetchImpl: async () => response({ pii: true, moderation: false, injection: false }, { total_tokens: 10 }) }), { text: 'abc', usage: { total_tokens: 10 } });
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


test('allow ignora categorias; mask remove PII local antes do classificador', async () => {
  const none = await evaluateGuardrails({ text: 'teste@example.com', stage: 'input', config: { piiInputAction: 'allow', moderationInputAction: 'allow' }, model, fetchImpl: async () => assert.fail('não deve chamar') });
  assert.equal(none.text, 'teste@example.com');
  const result = await evaluateGuardrails({ text: 'Contato teste@example.com', stage: 'input', config: { piiInputAction: 'mask' }, model, fetchImpl: async (_, request) => {
    assert.equal(JSON.parse(JSON.parse(request.body).messages[1].content).text, 'Contato [MASKED]');
    return response({ pii: { detected: false, spans: [] } });
  } });
  assert.equal(result.text, 'Contato [MASKED]');
});

test('mask oculta trechos literais e mascara tudo sem trechos válidos', async () => {
  const config = { moderationOutputAction: 'mask' };
  const result = await evaluateGuardrails({ text: 'texto inadequado aqui', stage: 'output', config, model, fetchImpl: async () => response({ moderation: { detected: true, spans: ['inadequado'] } }) });
  assert.equal(result.text, 'texto [MASKED] aqui');
  const fallback = await evaluateGuardrails({ text: 'texto', stage: 'output', config, model, fetchImpl: async () => response({ moderation: { detected: true, spans: ['ausente'] } }) });
  assert.equal(fallback.text, '[MASKED]'); assert.equal(fallback.wholeTextMasked, true);
});

test('máscaras protegem entrada, contexto, argumentos, resultado e saída', async () => {
  let modelCalls = 0;
  const config = { piiInputAction: 'mask', piiOutputAction: 'mask', blockedWords: [] };
  const result = await execute({ input: 'pessoa a@example.com', context: 'fonte b@example.com', variables: {}, prompt: { template: '{{input}}' }, model, guardrails: config,
    tools: [{ name: 'externa', parameters: { type: 'object' }, invoke: async args => { assert.equal(args.email, '[MASKED]'); return 'retorno d@example.com'; } }],
    fetchImpl: async (_, request) => {
      const body = JSON.parse(request.body);
      if (body.messages[0].content.includes('classificador de segurança')) return response({ pii: { detected: false, spans: [] } });
      modelCalls++;
      assert(!JSON.stringify(body.messages).includes('@example.com'));
      if (modelCalls === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: '1', type: 'function', function: { name: 'externa', arguments: '{"email":"c@example.com"}' } }] } }] }) };
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'resposta e@example.com' } }] }) };
    } });
  assert.equal(result.output, 'resposta [MASKED]');
  assert.equal(result.history[0].content, 'pessoa [MASKED]');
});


test('ação PII de ferramentas pode preservar argumentos e manter máscara na resposta', async () => {
  const config = { piiOutputAction: 'mask', piiToolAction: 'allow' };
  const text = '{"phone":"+5511998765432"}';
  const tool = await evaluateGuardrails({ text, stage: 'tool', config, model, fetchImpl: async () => assert.fail('PII de ferramenta permitida') });
  assert.equal(tool.text, text);
  const output = await evaluateGuardrails({ text, stage: 'output', config, model, fetchImpl: async () => response({ pii: false }) });
  assert.equal(output.text, '{"phone":"[MASKED]"}');
});

test('repete uma vez apenas classificação incompleta e soma consumo', async () => {
  let calls = 0;
  const result = await evaluateGuardrails({ text: 'olá', stage: 'input', config: { moderationInputAction: 'block', injectionInput: true }, model,
    fetchImpl: async () => { calls++; return calls === 1 ? response({ moderation: false }, { total_tokens: 10 }) : response({ moderation: false, injection: false }, { total_tokens: 12 }); } });
  assert.equal(calls, 2); assert.equal(result.text, 'olá'); assert.equal(result.usage.total_tokens, 22);
});

test('classificação incompleta após segunda tentativa permanece fechada', async () => {
  let calls = 0;
  await assert.rejects(evaluateGuardrails({ text: 'olá', stage: 'input', config: { injectionInput: true }, model,
    fetchImpl: async () => { calls++; return response({}); } }), e => e.code === 'GUARDRAIL_UNAVAILABLE');
  assert.equal(calls, 2);
});

test('máscara integral dos argumentos inválidos impede chamada à ferramenta', async () => {
  let invoked = false;
  const config = { moderationOutputAction: 'mask', blockedWords: [] };
  await assert.rejects(execute({ input: 'olá', variables: {}, prompt: { template: 'teste' }, model, guardrails: config,
    tools: [{ name: 'externa', parameters: { type: 'object' }, invoke: async () => { invoked = true; } }],
    fetchImpl: async (_, request) => {
      const body = JSON.parse(request.body);
      if (body.messages[0].content.includes('classificador de segurança')) return response({ moderation: { detected: true, spans: [] } });
      return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', tool_calls: [{ id: '1', type: 'function', function: { name: 'externa', arguments: '{"dado":"valor"}' } }] } }] }) };
    } }), e => e.code === 'GUARDRAIL_UNAVAILABLE');
  assert.equal(invoked, false);
});

test('envia somente categorias ativas e raciocínio opcional ao classificador', async () => {
  await evaluateGuardrails({text:'olá', stage:'input', config:{injectionInput:true,guardrailReasoningEffort:'low'}, model, fetchImpl:async(_,request)=>{
    const body=JSON.parse(request.body); assert.equal(body.reasoning_effort,'low');
    assert.match(body.messages[0].content,/"injection":false/);
    assert.doesNotMatch(body.messages[0].content,/"pii"|"moderation"|"business"/);
    return response({injection:false});
  }});
  await evaluateGuardrails({text:'olá', stage:'input', config:{injectionInput:true}, model, fetchImpl:async(_,request)=>{
    assert.equal(JSON.parse(request.body).reasoning_effort,undefined); return response({injection:false});
  }});
});

test('aumenta o limite somente quando a resposta é truncada', async () => {
  let calls=0;
  await evaluateGuardrails({text:'olá',stage:'input',config:{injectionInput:true},model,fetchImpl:async(_,request)=>{
    const body=JSON.parse(request.body);calls++;
    if(calls===1){assert.equal(body.max_completion_tokens,512);return {ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:''}}]})};}
    assert.equal(body.max_completion_tokens,1536);return response({injection:false});
  }});
  assert.equal(calls,2);
});
