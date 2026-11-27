'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, render } = require('../lib/agent');

const base = () => ({ input: 'Olá', variables: { msg: { topic: 'teste' } }, prompt: { template: 'Ajude em {{msg.topic}}' }, model: { endpoint: 'https://example.test/v1/chat/completions', name: 'test', timeoutMs: 1000 }, guardrails: { blockedWords: [] } });
test('compõe prompt e troca mensagens com endpoint compatível', async () => {
  const options = base();
  options.fetchImpl = async (url, request) => {
    assert.equal(url.pathname, '/v1/chat/completions');
    assert.deepEqual(JSON.parse(request.body).messages, [{ role: 'system', content: 'Ajude em teste' }, { role: 'user', content: 'Olá' }]);
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'Olá!' } }], usage: { total_tokens: 3 } }) };
  };
  const result = await execute(options);
  assert.equal(result.output, 'Olá!');
  assert.deepEqual(result.usage, { total_tokens: 3 });
  assert.deepEqual(result.history, [{ role: 'user', content: 'Olá' }, { role: 'assistant', content: 'Olá!' }]);
});
test('executa ferramenta autorizada e devolve resultado ao modelo', async () => {
  const options = base(); let calls = 0;
  options.tools = [{ name: 'soma', description: 'soma', parameters: { type: 'object' }, invoke: async args => String(args.a + args.b) }];
  options.fetchImpl = async (url, request) => {
    calls++;
    if (calls === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'soma', arguments: '{"a":2,"b":3}' } }] } }] }) };
    assert.equal(JSON.parse(request.body).messages.at(-1).content, '5');
    return { ok: true, json: async () => ({ choices: [{ message: { content: '5' } }] }) };
  };
  assert.equal((await execute(options)).output, '5');
});
test('recusa ferramenta não autorizada', async () => {
  const options = base(); options.fetchImpl = async () => ({ ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ id: '1', type: 'function', function: { name: 'desconhecida', arguments: '{}' } }] } }] }) });
  await assert.rejects(execute(options), /não autorizada/);
});
test('bloqueia entrada antes da chamada e saída antes da entrega', async () => {
  const options = base(); options.guardrails.blockedWords = ['segredo']; options.input = 'SEGREDO';
  options.fetchImpl = () => { throw new Error('não deveria chamar'); };
  await assert.rejects(execute(options), /bloqueou entrada/);
  options.input = 'Olá'; options.fetchImpl = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'segredo' } }] }) });
  await assert.rejects(execute(options), /bloqueou saída/);
});
test('reporta variável ausente e resposta HTTP inválida', async () => {
  assert.throws(() => render('{{msg.ausente}}', { msg: {} }), /ausente/);
  const options = base(); options.fetchImpl = async () => ({ ok: false, status: 401 });
  await assert.rejects(execute(options), /HTTP 401/);
});

test('reavalia resposta incompatível com estado antes de enviá-la', async () => {
  const options=base(); let calls=0;
  options.outputFeedback=text=>text==='resposta incompatível'?'Use a ferramenta correta.':null;
  options.fetchImpl=async (url,request)=>{calls++; const body=JSON.parse(request.body);if(calls===2)assert.match(body.messages.at(-1).content,/ferramenta correta/);return {ok:true,json:async()=>({choices:[{message:{content:calls===1?'resposta incompatível':'resposta válida'}}]})}};
  const result=await execute(options);assert.equal(result.output,'resposta válida');assert.equal(calls,2);assert.equal(result.history.length,2);
});

test('agente pode corrigir evento de estado recusado sem aceitar a transição', async () => {
 const options=base();let calls=0;
 options.tools=[{name:'agent_state_transition',parameters:{type:'object'},invoke:async()=>{throw new Error('Máquina de estados: transição não permitida')}}];
 options.fetchImpl=async (url,request)=>{calls++;const messages=JSON.parse(request.body).messages;if(calls===1)return {ok:true,json:async()=>({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'x',type:'function',function:{name:'agent_state_transition',arguments:'{}'}}]}}]})};assert.match(messages.at(-1).content,/Transição recusada/);return {ok:true,json:async()=>({choices:[{message:{content:'Vou solicitar a confirmação.'}}]})}};
 const result=await execute(options);assert.equal(result.output,'Vou solicitar a confirmação.');assert.equal(calls,2);
});
