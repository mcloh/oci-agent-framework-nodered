# Arquitetura implementada

O harness é o ponto de coordenação da execução. Os nodes de agente, RAG e MCP são selecionados na configuração do harness; a entrada e a saída do harness são conectadas ao fluxo Node-RED por fios.

```mermaid
flowchart LR
    C[Cliente ou sistema] --> NR[Entrada Node-RED]
    NR --> H[Agent harness]
    H --> S[Identificador de sessão]
    H --> GI[Guardrails de entrada]
    GI --> R[RAG search opcional]
    R --> REST[API REST RAG]
    REST --> DB[(Oracle AI Database)]
    H --> MCP[MCP servers permitidos]
    H --> A[AI agent]
    A --> P[Prompt]
    A --> M[Modelo Chat Completions]
    A --> MEM[Memória no context store]
    A --> G[Guardrails de entrada e saída]
    A --> T[Ferramenta HTTP opcional]
    A --> MCP
    G --> GM[LLM avaliador]
    A --> OUT[Resposta Node-RED]
    ING[RAG ingest] --> REST
    DB --> ONNX[Modelo ONNX de embeddings]
```

A integração do agente com o modelo usa Chat Completions e ferramentas no formato compatível com OpenAI. A implementação depende do comportamento real do provedor; compatibilidade de nome ou URL não garante suporte a todos os parâmetros ou ferramentas.

## Ciclo de execução

1. O harness resolve a sessão configurada e valida o identificador quando a origem é um header ou propriedade de mensagem.
2. O agente avalia os guardrails de entrada antes de buscar RAG ou abrir sessões MCP.
3. O RAG search opcional consulta o segmento configurado. Os trechos são passados ao agente como contexto não confiável e são inspecionados pelos guardrails de entrada.
4. O harness conecta os servidores MCP e obtém as ferramentas explicitamente permitidas. O agente envia descrições e schemas ao modelo.
5. Quando o modelo solicita uma ferramenta, o runtime verifica se ela está autorizada, inspeciona seus argumentos como saída, executa-a e inspeciona o resultado como entrada. O número de iterações do agente é limitado.
6. A resposta final passa pelos guardrails de saída. Em sucesso, o histórico de usuário e assistente é atualizado; o harness encerra as sessões MCP e entrega a mensagem.

## Estado e limites

A memória pertence ao node de agente e é separada por identificador de sessão. O context store padrão do Node-RED é volátil; persistência depende da configuração do runtime. O número de mensagens é limitado, mas não há TTL, política de exclusão nem limite global de sessões implementados pelo framework. Chamadas simultâneas à mesma sessão são recusadas no mesmo node de agente.

Os guardrails baseados em LLM são classificadores probabilísticos. O prompt instrui o agente a tratar contexto como dados não confiáveis, mas isso não é uma barreira formal contra prompt injection. A avaliação de saída não desfaz ações externas já realizadas. Os argumentos das ferramentas não são validados contra JSON Schema pelo framework. Não há aprovação humana, A2A, streaming de resposta, observabilidade OpenTelemetry ou suporte a múltiplas ferramentas HTTP configuradas no agente.

O serviço Oracle emprega um token de aplicação único. O filtro cliente/projeto organiza e restringe as consultas quando usado, mas não impede que um portador do token escolha outro segmento. Um componente externo deve autenticar e autorizar os usuários por escopo quando necessário.
