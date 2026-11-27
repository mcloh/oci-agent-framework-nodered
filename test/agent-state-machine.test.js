'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseMachine, apply } = require('../lib/agent-state-machine');
const spec = parseMachine({ initial: 'waiting', transitions: [
  { from: 'waiting', to: 'confirmed', event: 'confirm', source: 'flow' },
  { from: 'confirmed', to: 'complete', event: 'finish', source: 'agent' }
] });
test('transição compartilha dados sem alterar o estado anterior', () => {
  const before = { status: 'waiting', data: { flow: { line: '123' } } };
  assert.deepEqual(apply(spec, before, 'confirm', 'flow', { accepted: true }), { status: 'confirmed', data: { flow: { line: '123', accepted: true } }, lastEvent: 'confirm', lastSource: 'flow' });
  assert.deepEqual(before, { status: 'waiting', data: { flow: { line: '123' } } });
});
test('modelo não pode acionar evento reservado ao fluxo', () => {
  assert.throws(() => apply(spec, { status: 'waiting', data: {} }, 'confirm', 'agent'), /não permitida/);
  assert.throws(() => apply(spec, { status: 'waiting', data: {} }, 'finish', 'agent'), /não permitida/);
});
test('rejeita regras ambíguas e dados inválidos', () => {
  assert.throws(() => parseMachine({ initial:'a', transitions:[{from:'a',to:'b',event:'e',source:'flow'},{from:'a',to:'c',event:'e',source:'flow'}] }), /ambígua/);
  assert.throws(() => apply(spec, {status:'waiting'}, 'confirm', 'flow', []), /objeto/);
});

test('orquestrador transmite estado ao especialista e persiste entre turnos', async () => {
  const { orchestrate } = require('../lib/orchestrator');
  const db = new Map();
  const node = { id:'supervisor', context:()=>({get:k=>db.get(k), set:(k,v)=>db.set(k,v)}), warn:()=>{} };
  const def = JSON.stringify({ initial:'waiting', transitions:[{from:'waiting',to:'confirmed',event:'confirm',source:'flow'},{from:'confirmed',to:'done',event:'finish',source:'agent'}] });
  const child={ id:'child',type:'ai-agent', orchestrateAgent: async (msg, state) => {
    assert.equal(state.sharedState.current.status, 'confirmed');
    assert.equal(state.sharedState.current.data.flow.accepted, true);
    msg.payload='especialista';
  }};
  const RED={nodes:{getNode:id=>({memory:{storage:'volatile'},child})[id]}};
  const agent={id:'supervisor',runAgent:async (msg,tools,context)=>{
    assert.equal(JSON.parse(context).estado_compartilhado.status,'confirmed');
    const delegate=tools.find(t=>t.name==='local_child'); assert.deepEqual(JSON.parse(await delegate.invoke({message:'tarefa'})).resposta,'especialista');
    const transition=tools.find(t=>t.name==='agent_state_transition');
    await assert.rejects(transition.invoke({event:'confirm'}),/não permitida/);
    await transition.invoke({event:'finish',data:{done:true}});
  }};
  const msg={payload:'ok',agentSessionId:'session',agentStateEvent:{event:'confirm',data:{accepted:true}}};
  await orchestrate({RED,node,agent,config:{memory:'memory',stateMachine:def,a2aAgents:'["child"]'},msg});
  assert.equal(msg.agentState.status,'done');
  assert.equal(msg.agentState.data.flow.accepted,true);
  const agent2={id:'supervisor',runAgent:async (msg,tools,context)=>{assert.equal(JSON.parse(context).estado_compartilhado.status,'done')}};
  await orchestrate({RED,node,agent:agent2,config:{memory:'memory',stateMachine:def},msg:{payload:'próxima',agentSessionId:'session'}});
});

test('entrada literal confirma apenas no estado configurado', () => {
  const { inputEvent }=require('../lib/agent-state-machine');
  const m=parseMachine({initial:'waiting',transitions:[{from:'waiting',to:'confirmed',event:'yes',source:'flow'}],inputEvents:[{state:'waiting',event:'yes',equals:['sim','sim, por favor']}]});
  assert.deepEqual(inputEvent(m,'waiting','  SIM, POR FAVOR '),{event:'yes'});
  assert.equal(inputEvent(m,'confirmed','sim'),null);
  assert.equal(inputEvent(m,'waiting','não, sim'),null);
});

test('bloqueia ferramenta fora do estado permitido', async () => {
  const {orchestrate}=require('../lib/orchestrator');
  const m=new Map(),node={id:'a',context:()=>({get:k=>m.get(k),set:(k,v)=>m.set(k,v)}),warn:()=>{}};
  const local={id:'server',type:'local-mcp-server',getTools:()=>[{name:'sensitive',invoke:async()=>{throw new Error('não deveria executar')}}]};
  const RED={nodes:{getNode:id=>({memory:{storage:'volatile'},server:local})[id]}};
  const agent={id:'a',runAgent:async(msg,tools)=>{await assert.rejects(async()=>tools.find(t=>t.name==='sensitive').invoke({}),/indisponível/);}};
  await orchestrate({RED,node,agent,config:{memory:'memory',servers:'["server"]',stateMachine:JSON.stringify({initial:'waiting',transitions:[],allowedTools:{waiting:[]}})},msg:{payload:'oi',agentSessionId:'session'}});
});
