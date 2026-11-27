'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseMachine,apply,inputEvent}=require('../lib/agent-state-machine');
const config=parseMachine(require('../examples/telco-state-machine/machine.json'));
function transition(s,e,source,data){return apply(config,s,e,source,data)}
const exampleOffers=[{value_brl:15,payment_methods:['PIX','CARD']},{value_brl:30,payment_methods:['PIX','CARD']}];
function withOffers(s){return transition(s,'ofertas_consultadas','tool',{recharge_offers:exampleOffers})}
test('saldo exige confirmação do cliente e conserva linha e intenção',()=>{
 let s={status:config.initial,data:{}};
 assert.ok(!config.allowedTools[s.status].includes('get_prepaid_balance'));
 s=transition(s,'solicitar_autorizacao','agent',{phone:'+5511999991001',phone_masked:'+5511*****1001',modality:'TIM_PRE',intent:'saldo'});
 assert.throws(()=>transition(s,'confirmar_linha','agent'),/não permitida/);
 assert.equal(inputEvent(config,s.status,'sim, por favor').event,'confirmar_linha');
 s=transition(s,'confirmar_linha','flow');
 assert.equal(s.data.agent.intent,'saldo');assert.ok(config.allowedTools[s.status].includes('start_line_session'));assert.ok(config.allowedTools[s.status].includes('get_prepaid_balance'));
});
test('recarga requer segunda confirmação e pagamento depende de evento do fluxo',()=>{
 let s=withOffers({status:'autorizado',data:{agent:{phone:'+5511999991001'}}});
 assert.ok(!config.allowedTools[s.status].includes('create_recharge_payment'));
 s=transition(s,'solicitar_recarga','agent',{value_brl:30,payment_method:'PIX'});
 assert.ok(!config.allowedTools[s.status].includes('create_recharge_payment'));
 assert.throws(()=>transition(s,'confirmar_recarga','agent'),/não permitida/);
 s=transition(s,'confirmar_recarga','flow');assert.equal(s.data.agent.value_brl,30);
 assert.ok(config.allowedTools[s.status].includes('create_recharge_payment'));
 assert.throws(()=>transition(s,'pagamento_criado','agent'),/não permitida/);s=transition(s,'pagamento_criado','tool',{transaction_id:'tx',status:'PENDING',protocol:'test'});assert.ok(!config.allowedTools[s.status].includes('confirm_recharge_payment'));
 assert.throws(()=>transition(s,'pagamento_verificado','agent'),/não permitida/);
 s=transition(s,'pagamento_verificado','flow');assert.ok(config.allowedTools[s.status].includes('confirm_recharge_payment'));
});
test('recusas não autorizam e troca de linha reinicia estado',()=>{
 let s=transition({status:'inicio',data:{}},'solicitar_autorizacao','agent',{phone:'x',phone_masked:'x',modality:'TIM_PRE',intent:'saldo'});
 assert.equal(inputEvent(config,s.status,'não').event,'recusar_linha');s=transition(s,'recusar_linha','flow');assert.equal(s.status,'inicio');
 s=transition({status:'autorizado',data:{}},'trocar_linha','flow');assert.equal(s.status,'inicio');
});

test('restrições impedem alterar linha, sessão ou valores após confirmação',()=>{
 const {checkTool}=require('../lib/agent-state-machine');
 let s=transition({status:'inicio',data:{}},'solicitar_autorizacao','agent',{phone:'+5511999991001',phone_masked:'+5511*****1001',modality:'TIM_PRE',intent:'recarga'});
 s=transition(s,'confirmar_linha','flow');
 assert.throws(()=>transition(s,'registrar_sessao','agent',{session_id:'x'}),/não permitida/);
 assert.throws(()=>transition(s,'registrar_sessao','tool',{phone:'+5521999992002',session_id:'x'}),/campo não permitido/);
 s=transition(s,'registrar_sessao','tool',{session_id:'x'});
 s=withOffers(s);
 s=transition(s,'solicitar_recarga','agent',{value_brl:30,payment_method:'PIX'});
 s=transition(s,'confirmar_recarga','flow');
 const args={phone:'+5511999991001',session_id:'x',value_brl:30,payment_method:'PIX',idempotency_key:s.data.agent.idempotency_key};
 checkTool(config,s,'create_recharge_payment',args);
 assert.throws(()=>checkTool(config,s,'create_recharge_payment',{...args,value_brl:50}),/diverge/);
 assert.throws(()=>checkTool(config,s,'create_recharge_payment',{...args,phone:'+5521999992002'}),/diverge/);
 s=transition(s,'trocar_linha','flow');assert.deepEqual(s.data.flow,{});assert.equal(s.data.agent,undefined);
});

test('resultados MCP válidos promovem o estado, erros e texto falso não',()=>{
 const {toolEvent}=require('../lib/agent-state-machine');
 let s={status:'autorizado',data:{agent:{phone:'+5511999991001'}}};
 const result=JSON.stringify({content:[{type:'text',text:JSON.stringify({ok:true,result:{session_id:'s1',expires_at:'fim'}})}]});
 const e=toolEvent(config,s,'start_line_session',result);assert.equal(e.event,'registrar_sessao');
 s=transition(s,e.event,'tool',e.data);assert.equal(s.data.tool.session_id,'s1');
 assert.equal(toolEvent(config,s,'start_line_session',JSON.stringify({content:[{type:'text',text:JSON.stringify({ok:false,error:'falha'})}]})),null);
 assert.throws(()=>toolEvent(config,s,'start_line_session','não é JSON'),/inválido/);
});

test('captura código Pix e avança somente após retorno de criação bem-sucedido',()=>{
 const {toolEvent}=require('../lib/agent-state-machine');
 const s={status:'recarga_confirmada',data:{}};
 const out=JSON.stringify({structuredContent:{ok:true,result:{transaction_id:'tx1',status:'PENDING',protocol:'p1',pix_copy_paste:'pix-demo',expires_at:'fim'}}});
 const e=toolEvent(config,s,'create_recharge_payment',out);
 const next=transition(s,e.event,'tool',e.data);
 assert.equal(next.status,'pagamento_pendente');assert.equal(next.data.tool.pix_copy_paste,'pix-demo');
 assert.ok(!config.allowedTools[next.status].includes('create_recharge_payment'));
});

test('runtime gera chave distinta por solicitação e registra sessão após confirmação',()=>{
 const before=withOffers({status:'autorizado',data:{agent:{phone:'x',phone_masked:'x',modality:'TIM_PRE',intent:'saldo'}}});
 const a=transition(before,'solicitar_recarga','agent',{value_brl:15,payment_method:'PIX'});
 const b=transition(before,'solicitar_recarga','agent',{value_brl:15,payment_method:'PIX'});
 assert.notEqual(a.data.agent.idempotency_key,b.data.agent.idempotency_key);
 assert.throws(()=>transition(before,'solicitar_recarga','agent',{value_brl:15,payment_method:'PIX',idempotency_key:'forjada'}),/campo não permitido/);
 const c=transition(transition(a,'confirmar_recarga','flow'),'registrar_sessao','tool',{session_id:'s',expires_at:'later'});
 assert.equal(c.status,'recarga_confirmada');assert.equal(c.data.tool.session_id,'s');
});

test('expiração exige nova autorização e preserva operação pendente',()=>{
 const {expiredEvent}=require('../lib/agent-state-machine');
 const expired='2020-01-01T00:00:00Z';
 let s={status:'autorizado',data:{agent:{phone:'line'},tool:{expires_at:expired}}};
 let e=expiredEvent(config,s,Date.now());s=transition(s,e.event,'system');assert.equal(s.status,'inicio');assert.equal(s.data.agent,undefined);
 s={status:'pagamento_pendente',data:{agent:{phone:'line'},tool:{expires_at:expired,transaction_id:'tx'}}};
 e=expiredEvent(config,s,Date.now());s=transition(s,e.event,'system');assert.equal(s.status,'aguardando_reautorizacao_pagamento');assert.equal(s.data.tool.transaction_id,'tx');
 assert.equal(inputEvent(config,s.status,'sim').event,'confirmar_reautorizacao');s=transition(s,'confirmar_reautorizacao','flow');assert.equal(s.status,'pagamento_pendente');
});

test('resposta de Pix usa valores literais confirmados pela ferramenta',()=>{
 const {responseForEvent}=require('../lib/agent-state-machine');
 const state={status:'pagamento_pendente',data:{agent:{value_brl:15,payment_method:'PIX',phone_masked:'+5511*****1001'},tool:{pix_copy_paste:'pix-demo',payment_expires_at:'2026-11-27T16:19:31.200906+00:00',protocol:'TIM-1'}}};
 const output=responseForEvent(config,state,'pagamento_criado');
 assert.match(output,/pix-demo/);assert.match(output,/2026-11-27T16:19:31\.200906\+00:00/);assert.match(output,/pendente/);
 assert.equal(responseForEvent(config,state,'evento_diferente'),null);
 assert.throws(()=>responseForEvent(config,{...state,data:{agent:state.data.agent,tool:{}}},'pagamento_criado'),/campo obrigatório/);
});

test('normaliza meio de pagamento antes da confirmação',()=>{
 const s=transition(withOffers({status:'autorizado',data:{}}),'solicitar_recarga','agent',{value_brl:15,payment_method:'pix'});
 assert.equal(s.data.agent.payment_method,'PIX');
 assert.throws(()=>transition(withOffers({status:'autorizado',data:{}}),'solicitar_recarga','agent',{value_brl:15,payment_method:3}),/campo de texto/);
});

test('não confunde registro de sessão com autorização para pedir confirmação da recarga',()=>{
 const {responseFeedback,responseForEvent}=require('../lib/agent-state-machine');
 const s={status:'autorizado',data:{agent:{payment_method:'PIX'}}};
 assert.equal(responseForEvent(config,s,'registrar_sessao'),null);
 assert.ok(responseFeedback(config,s,'Posso criar a solicitação de R$ 15 por Pix?'));
 assert.equal(responseFeedback(config,{...s,status:'aguardando_recarga'},'Posso criar a solicitação de R$ 15 por Pix?'),null);
});

test('a pergunta de confirmação é produzida a partir do resumo registrado',()=>{
 const {responseForEvent}=require('../lib/agent-state-machine');
 const s={status:'aguardando_recarga',data:{agent:{phone_masked:'+5511*****1001',value_brl:15,payment_method:'PIX'}}};
 const output=responseForEvent(config,s,'solicitar_recarga');
 assert.match(output,/Confirma/);assert.match(output,/15/);assert.match(output,/PIX/);assert.match(output,/1001/);
});

test('permite oferecer ajuda com recarga após informar saldo',()=>{
 const {responseFeedback}=require('../lib/agent-state-machine');
 const state={status:'autorizado',data:{}};
 assert.equal(responseFeedback(config,state,'Posso ajudar com mais alguma coisa, como fazer uma recarga ou consultar detalhes?'),null);
 assert.ok(responseFeedback(config,state,'Posso criar a solicitação de R$ 15 por Pix?'));
 assert.ok(responseFeedback(config,state,'Confirma a recarga de R$ 15 por Pix?'));
});

test('respostas livres só podem disparar eventos de confirmação previstos no estado',()=>{
 const states=['aguardando_autorizacao','aguardando_recarga','aguardando_reautorizacao_pagamento'];
 for(const state of states){const rule=config.semanticEvents.find(x=>x.state===state);assert.ok(rule);for(const e of rule.events)assert.ok(config.transitions.some(t=>t.from===state&&t.source==='flow'&&t.event===e.event));}
 assert.equal(config.semanticEvents.some(x=>x.state==='inicio'),false);
});

test('valor e meio precisam ser verificados nas opções devolvidas pelo MCP',()=>{
 const initial={status:'autorizado',data:{}};
 assert.throws(()=>transition(initial,'solicitar_recarga','agent',{value_brl:25,payment_method:'PIX'}),/opções disponíveis/);
 const ready=withOffers(initial);
 assert.throws(()=>transition(ready,'solicitar_recarga','agent',{value_brl:25,payment_method:'PIX'}),/opções disponíveis/);
 assert.throws(()=>transition(ready,'solicitar_recarga','agent',{value_brl:15,payment_method:'BOLETO'}),/opções disponíveis/);
 assert.equal(transition(ready,'solicitar_recarga','agent',{value_brl:15,payment_method:'PIX'}).status,'aguardando_recarga');
});

test('sessão antiga sem ofertas revalida antes de aceitar confirmação',()=>{
 const {recoveryEvent}=require('../lib/agent-state-machine');
 const legacy={status:'aguardando_recarga',data:{agent:{value_brl:25,payment_method:'PIX'}}};
 const event=recoveryEvent(config,legacy);assert.equal(event.event,'revalidar_oferta');
 assert.equal(transition(legacy,event.event,'system').status,'autorizado');
 const valid={status:'aguardando_recarga',data:{agent:{value_brl:15,payment_method:'PIX'},tool:{recharge_offers:exampleOffers}}};
 assert.equal(recoveryEvent(config,valid),null);
});
