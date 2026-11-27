'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execute, render } = require('../lib/agent');
const { checkTool } = require('../lib/agent-state-machine');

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

test('agente recupera pré-condição ausente sem executar a ferramenta bloqueada', async () => {
 const options=base(), state={data:{agent:{phone:'line'}}}, spec={toolConstraints:{balance:{phone:'agent.phone',session_id:'tool.session_id'}}};let modelCalls=0,balanceCalls=0;
 options.tools=[{name:'balance',parameters:{type:'object'},invoke:async args=>{checkTool(spec,state,'balance',args);balanceCalls++;return 'saldo'}},{name:'start_session',parameters:{type:'object'},invoke:async()=>{state.data.tool={session_id:'session'};return JSON.stringify(state.data.tool)}}];
 const call=(id,name,args)=>({ok:true,json:async()=>({choices:[{message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]})});
 options.fetchImpl=async(_url,request)=>{modelCalls++;const messages=JSON.parse(request.body).messages;if(modelCalls===1)return call('1','balance',{phone:'line',session_id:'invented'});if(modelCalls===2){const feedback=JSON.parse(messages.at(-1).content);assert.equal(feedback.reason,'missing_state');assert.equal(feedback.statePath,'tool.session_id');assert.equal(balanceCalls,0);return call('2','start_session',{})}if(modelCalls===3)return call('3','balance',{phone:'line',session_id:'session'});return {ok:true,json:async()=>({choices:[{message:{content:'Saldo consultado.'}}]})}};
 assert.equal((await execute(options)).output,'Saldo consultado.');assert.equal(balanceCalls,1);assert.equal(modelCalls,4);
});

test('falha operacional de ferramenta não é repetida automaticamente', async () => {
 const options=base();let calls=0;options.tools=[{name:'payment',parameters:{type:'object'},invoke:async()=>{calls++;throw new Error('Falha externa')}}];
 options.fetchImpl=async()=>({ok:true,json:async()=>({choices:[{message:{tool_calls:[{id:'1',type:'function',function:{name:'payment',arguments:'{}'}}]}}]})});
 await assert.rejects(execute(options),/Falha externa/);assert.equal(calls,1);
});

test('recusas repetidas respeitam o limite de iterações', async () => {
 const options=base(),state={data:{}},spec={toolConstraints:{balance:{session_id:'tool.session_id'}}};let attempts=0;
 options.maxIterations=2;options.tools=[{name:'balance',parameters:{type:'object'},invoke:async args=>{attempts++;checkTool(spec,state,'balance',args)}}];
 options.fetchImpl=async()=>({ok:true,json:async()=>({choices:[{message:{tool_calls:[{id:'1',type:'function',function:{name:'balance',arguments:'{}'}}]}}]})});
 await assert.rejects(execute(options),/Limite de iterações/);assert.equal(attempts,2);
});
