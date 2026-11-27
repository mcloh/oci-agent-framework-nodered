# Arquitetura implementada

O **AI agent** incorpora o harness e é o ponto de coordenação da execução. Os nodes RAG, MCP e A2A são selecionados na configuração do Agent; a entrada e a saída do Agent são conectadas ao fluxo Node-RED por fios.

```mermaid
flowchart LR
    C[Cliente ou sistema] --> NR[Entrada Node-RED]
    NR --> A[AI agent e harness]
    AC[Cliente A2A] --> AI[A2A in]
    AI --> A
    A --> AO[A2A out]
    AO --> AC
    A --> S[Identificador de sessão]
    A --> GI[Guardrails de entrada]
    GI --> R[RAG search opcional]
    R --> REST[API REST RAG]
    REST --> DB[(Oracle AI Database)]
    DB --> ONNX[Modelo ONNX de embeddings]
    A --> MCP[Remote MCP servers]
    A --> LMCP[Local MCP server]
    LMCP --> MT[MCP tools]
    MT --> FLOW[Function / HTTP request / Subflow]
    FLOW --> MR[MCP tool response]
    EXT[Cliente MCP externo] -. HTTPS opcional .-> LMCP
    A --> LOCAL[Agents locais]
    A --> REMOTE[Remote agents]
    REMOTE --> A2A[Serviços A2A externos]
    A --> P[Prompt]
    A --> M[Modelo Chat Completions]
    A --> MEM[Memória: context store ou Oracle]
    A --> FSM[Máquina de estados compartilhada opcional]
    FSM --> MEM
    A --> G[Guardrails de entrada e saída]
    G --> GM[LLM avaliador]
    A --> OUT[Resposta Node-RED]
    OUT -. opcional .-> LOG[Oracle agent logs]
    LOG --> LOGDB[(Oracle: logs JSON)]
    ING[RAG ingest] --> REST
```

O Agent seleciona diretamente Agents locais e Remote agents; os componentes selecionados não precisam de fios entre si. A integração com o modelo usa Chat Completions e ferramentas no formato compatível com OpenAI. A implementação depende do comportamento real do provedor.

## Ciclo de execução

1. O Agent resolve a sessão configurada e valida o identificador quando a origem é um header ou propriedade de mensagem.
2. Os guardrails de entrada são avaliados antes da busca RAG ou da conexão MCP.
3. O RAG opcional consulta o segmento configurado. Os trechos são passados como contexto não confiável e inspecionados pelos guardrails.
4. O Agent conecta servidores MCP, obtém as ferramentas explicitamente permitidas e disponibiliza ao modelo os agentes locais e remotos selecionados como ferramentas de delegação.
5. Quando o modelo solicita uma ferramenta ou delegação, o runtime verifica se está autorizada, inspeciona argumentos como saída e resultado como entrada. O número de iterações e as delegações são limitados.
6. A resposta final passa pelos guardrails de saída. Em sucesso, o histórico é atualizado; as sessões MCP são encerradas e o Agent entrega a mensagem.

## Estado e limites

A máquina de estados opcional no Agent raiz compartilha transições e dados entre agentes locais da mesma sessão. A definição, as origens dos eventos e a liberação de ferramentas por estado são configuradas no Agent. Veja [Máquina de estados](agent-state-machine.md).

A memória pertence ao node Agent e é separada por identificador de sessão. O armazenamento pode usar o context store do Node-RED ou o schema Oracle `AGENT_MEMORY`. O context store padrão do Node-RED é volátil. No Oracle, a chave combina o ID do agente com o hash da sessão, e uma revisão detecta conflitos de atualização. O número de mensagens é limitado, mas não há TTL, política de exclusão nem limite global de sessões implementados pelo framework. Chamadas simultâneas à mesma sessão são recusadas no mesmo node de agente. Veja [Memória no Oracle](oracle-agent-memory.md).

A entrada A2A expõe JSON-RPC 0.3 e 1.0 e HTTP+JSON 1.0, Agent Card, eventos SSE e tarefas gerenciadas em memória. A saída A2A devolve a resposta do fluxo ao cliente. A delegação A2A remota suporta JSON-RPC 0.3 por `message/send`, com acompanhamento limitado por `tasks/get` e resposta textual concluída. Não suporta descoberta automática de Agent Card, streaming, arquivos, OAuth interativo ou retomada de `input-required`. A implementação limita ciclos e profundidade de delegação local; serviços remotos podem ter suas próprias cadeias e continuar uma tarefa após timeout.

Os guardrails baseados em LLM são classificadores probabilísticos. A verificação local identifica alguns formatos comuns de e-mail, CPF formatado e telefone brasileiro quando PII está ativado; ela não cobre todas as formas de dado pessoal. O prompt instrui o agente a tratar contexto como dados não confiáveis, mas isso não é uma barreira formal contra prompt injection. A avaliação de saída não desfaz ações externas já realizadas. Os argumentos das ferramentas não são validados contra JSON Schema pelo framework. Não há aprovação humana, streaming incremental de tokens do modelo ou observabilidade OpenTelemetry.

O serviço Oracle emprega um token de aplicação único. O filtro cliente/projeto organiza e restringe as consultas quando usado, mas não impede que um portador do token escolha outro segmento. Um componente externo deve autenticar e autorizar os usuários por escopo quando necessário.
