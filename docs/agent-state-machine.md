# Máquina de estados compartilhada

O campo opcional **Estados (JSON)** do AI agent aceita uma máquina de estados independente do domínio. Os nomes de estados, eventos, campos e ferramentas são definidos pela aplicação. O Agent raiz compartilha o estado com os agentes locais que chamar. A chave de persistência combina o ID do Agent raiz e a sessão. Uma configuração de memória é obrigatória: o estado acompanha seu armazenamento volátil ou Oracle; não altera o histórico individual dos agentes.

```json
{
  "initial": "aguardando_confirmacao",
  "transitions": [
    {"from":"aguardando_confirmacao", "event":"cliente_confirmou", "to":"autorizado", "source":"flow"},
    {"from":"autorizado", "event":"concluido", "to":"finalizado", "source":"agent"}
  ],
  "inputEvents": [
    {"state":"aguardando_confirmacao", "event":"cliente_confirmou", "equals":["sim", "sim, por favor"]}
  ],
  "allowedTools": {
    "aguardando_confirmacao": ["local_especialista"],
    "autorizado": ["local_especialista", "buscar_dados"],
    "finalizado": []
  }
}
```

A configuração opcional `semanticEvents` associa cada estado de espera a uma pergunta e a eventos `flow` candidatos, com uma descrição para cada intenção. Quando a entrada não corresponde a uma regra literal de `inputEvents`, o modelo configurado para guardrails classifica **a mensagem atual do usuário** entre esses eventos ou `unclear`. Na dúvida, em erro ou diante de retorno inválido, o estado permanece inalterado e o Agent solicita uma confirmação mais clara sem executar ferramentas. A classificação acrescenta uma chamada ao modelo somente nesses casos, é probabilística e não prova identidade, titularidade ou autorização. Eventos vindos de uma aplicação confiável ainda podem ser fornecidos diretamente em `msg.agentStateEvent`.

`source: flow` reserva a transição ao fluxo Node-RED; informe `msg.agentStateEvent = {event: "cliente_confirmou", data: {...}}` antes do Agent apenas após verificar a origem do evento. Opcionalmente, `inputEvents` associa textos literais a eventos reservados ao fluxo, apenas no estado indicado; a comparação ignora maiúsculas e espaços nas extremidades. Configure essas correspondências somente para etapas em que a resposta tenha significado inequívoco. Sem essa configuração, a resposta textual não gera evento automaticamente. `source: tool` reserva a transição ao retorno reconhecido de uma ferramenta; `toolEvents` define a ferramenta, estado, evento e campos extraídos de um resultado JSON com `ok: true` e um objeto `result`, diretamente ou encapsulado no retorno MCP. Outros contratos exigem adaptação. Os eventos de ferramenta são processados quando `allowedTools` está configurado e não vazio. `source: agent` permite a transição pela ferramenta `agent_state_transition`, disponível ao modelo e aos especialistas locais. Dados inseridos pelo fluxo, pelo agente e por ferramentas ficam em `data.flow`, `data.agent` e `data.tool`, respectivamente, sem que uma origem sobrescreva a outra. O estado também é entregue em `msg.agentState`.

Se `allowedTools` estiver presente e não vazio, somente as ferramentas listadas para o estado atual podem executar; estados ausentes não liberam ferramentas. Inclua também os nomes `local_<id>` dos agentes e os nomes das ferramentas MCP necessários. A ferramenta de transição permanece disponível para eventos `agent`. Sem `allowedTools`, não existe bloqueio de ferramentas por estado. Este mecanismo não autentica usuários nem autoriza operações: o fluxo deve validar eventos externos e só emitir confirmações a partir da entrada correta. Nunca configure uma transição de autorização como `agent`.

O estado é fornecido ao modelo como contexto não confiável e passa pelos guardrails de contexto. Não inclua segredos ou dados desnecessários. Dados e transições são persistidos imediatamente; efeitos externos e alterações de estado já realizadas não são desfeitos se uma etapa posterior falhar. Conflitos de atualização Oracle são recusados; não há repetição automática de chamadas a ferramentas. Agentes A2A remotos não compartilham automaticamente essa máquina, pois têm contratos e fronteiras de confiança próprios. A configuração é JSON no editor; não há editor visual de estados e transições.

As transições podem declarar `requiredKeys` para exigir dados antes de avançar, `uppercaseKeys` para normalizar texto e `generatedKeys` para gerar identificadores UUID no runtime. Regras `expirations` permitem emitir uma transição de origem `system` quando o timestamp configurado expira; campos opcionais em `toolEvents` são copiados somente quando presentes no retorno. `responseTemplates` pode devolver uma resposta determinística a partir dos campos do estado após uma transição causada por agente ou ferramenta, preservando valores literais; a resposta também passa pelos guardrails de saída. `responseChecks` permite rejeitar padrões de resposta incompatíveis com um estado e solicitar outra tentativa ao modelo dentro do limite de iterações. Expressões são verificações textuais, não uma garantia semântica.

Em uma instalação Oracle existente, execute [oracle-agent-state-schema.sql](../sql/oracle-agent-state-schema.sql) como `AGENT_MEMORY`, uma vez. Em instalações novas, [provision-agent-memory.py](../scripts/provision-agent-memory.py) cria a tabela junto à memória. Não há migração automática de máquinas nem exclusão automática de estados por TTL: planeje a mudança de definições e a retenção de dados.

Transições podem declarar `dataKeys` para limitar campos que a origem pode gravar e `clearData: true` para reiniciar os dados ao mudar de contexto. `matchAny` exige que dados de uma transição correspondam a uma opção recebida de uma ferramenta, por exemplo valor e meio de pagamento disponíveis. O mapa `toolConstraints` vincula argumentos de ferramentas a caminhos como `agent.recurso`, `tool.session_id` ou `flow.confirmation`; se um valor estiver ausente ou for diferente, a chamada é recusada. Essas comparações são aplicadas quando `allowedTools` está configurado e não vazio. Consulte um exemplo completo em [Telco](../examples/telco-state-machine/README.md).

Quando uma chamada é recusada antes de executar por uma regra de `allowedTools` ou `toolConstraints`, o Agent recebe um resultado estruturado `state_precondition_rejected` com o motivo e, quando aplicável, o nome do argumento e o caminho do estado. Ele pode escolher outro passo ou corrigir argumentos dentro do limite de iterações; a ferramenta recusada não é executada e o valor confirmado não é incluído nesse diagnóstico. Falhas de ferramentas já executadas continuam sendo erros e não são repetidas automaticamente.
