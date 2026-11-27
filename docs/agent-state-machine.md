# Máquina de estados compartilhada

O campo opcional **Estados (JSON)** do AI agent aceita uma máquina de estados. O Agent raiz compartilha o estado com os agentes locais que chamar. A chave de persistência combina o ID do Agent raiz e a sessão. Uma configuração de memória é obrigatória: o estado acompanha seu armazenamento volátil ou Oracle; não altera o histórico individual dos agentes.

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
    "autorizado": ["local_especialista", "get_prepaid_balance"],
    "finalizado": []
  }
}
```

`source: flow` reserva a transição ao fluxo Node-RED; informe `msg.agentStateEvent = {event: "cliente_confirmou", data: {...}}` antes do Agent apenas após verificar a origem do evento. Opcionalmente, `inputEvents` associa textos literais a eventos reservados ao fluxo, apenas no estado indicado; a comparação ignora maiúsculas e espaços nas extremidades. Configure essas correspondências somente para etapas em que a resposta tenha significado inequívoco. Sem essa configuração, a resposta textual não gera evento automaticamente. `source: agent` permite a transição pela ferramenta `agent_state_transition`, disponível ao modelo e aos especialistas locais. Dados inseridos pelo fluxo e pelo agente ficam em `data.flow` e `data.agent`, respectivamente, sem que uma origem sobrescreva a outra. O estado também é entregue em `msg.agentState`.

Se `allowedTools` estiver presente e não vazio, somente as ferramentas listadas para o estado atual podem executar; estados ausentes não liberam ferramentas. Inclua também os nomes `local_<id>` dos agentes e os nomes das ferramentas MCP necessários. A ferramenta de transição permanece disponível para eventos `agent`. Sem `allowedTools`, não existe bloqueio de ferramentas por estado. Este mecanismo não autentica usuários nem prova titularidade de linha: o fluxo deve validar eventos externos e só emitir confirmações a partir da entrada correta. Nunca configure uma transição de autorização como `agent`.

O estado é fornecido ao modelo como contexto não confiável e passa pelos guardrails de contexto. Não inclua segredos ou dados desnecessários. Dados e transições são persistidos imediatamente; efeitos externos e alterações de estado já realizadas não são desfeitos se uma etapa posterior falhar. Conflitos de atualização Oracle são recusados; não há repetição automática de chamadas a ferramentas. Agentes A2A remotos não compartilham automaticamente essa máquina, pois têm contratos e fronteiras de confiança próprios.

Em uma instalação Oracle existente, execute [oracle-agent-state-schema.sql](../sql/oracle-agent-state-schema.sql) como `AGENT_MEMORY`, uma vez. Em instalações novas, [provision-agent-memory.py](../scripts/provision-agent-memory.py) cria a tabela junto à memória. Não há migração automática de máquinas ou expiração de estados: planeje a mudança de definições e a retenção de dados.
