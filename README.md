# OCI Agent Framework for Node-RED

![Canvas ilustrativo do Node-RED com Agent, RAG, MCP e agentes especialistas](docs/agent-framework-cover.png)

Framework low-code para montar agentes de IA no Node-RED. O node **AI agent** incorpora o harness que coordena a recuperação RAG, as ferramentas MCP, a delegação A2A, a sessão e os guardrails. Modelos são acessados por endpoints compatíveis com OpenAI Chat Completions, incluindo endpoints compatíveis da OCI, OpenAI ou gateways como LiteLLM.

O repositório também contém scripts para construir uma base RAG em Oracle AI Database, gerar embeddings no banco e expor ingestão e busca por Oracle REST Data Services (ORDS).

## O que está implementado

- **AI agent:** incorpora o harness, executa buscas RAG, gerencia sessões MCP e delegação A2A, e usa prompt, modelo, guardrails e memória configuráveis.
- **Remote MCP server:** configura acesso Streamable HTTP via HTTPS, token Bearer opcional e uma lista explícita de ferramentas permitidas.
- **A2A in/out:** expõe um fluxo como agente A2A por HTTP, com Agent Card, JSON-RPC e autenticação Bearer.
- **Local MCP server e MCP tool:** publica ferramentas criadas com Function, HTTP request ou Subflow, acessíveis ao Agent e opcionalmente por endpoint MCP.
- **Remote agent:** representa um agente remoto para seleção direta no Agent, usando JSON-RPC A2A sobre HTTPS. Agents locais também podem ser selecionados.
- **RAG ingest / RAG search:** chamam o serviço REST de ingestão e consulta. Cliente, projeto e demais entradas aceitam valores fixos ou propriedades de `msg`.
- **Guardrails:** PII e moderação na entrada e saída, prompt injection na entrada, regras de negócio opcionais e seleção de um LLM avaliador. PII e moderação permitem escolher allow, block ou mask separadamente para entrada e saída; prompt injection pode ser ativado ou desativado. O padrão é block.
- **Sessão e memória:** o Agent obtém o identificador de um header HTTP, propriedade de `msg` ou `msg.agentSessionId` já preenchido. O histórico pode ser mantido no context store do Node-RED ou persistido no Oracle Database.
- **Estado compartilhado:** o Agent pode coordenar uma máquina de estados genérica entre agentes locais, com eventos literais ou interpretação semântica configurável, ferramentas, expiração e respostas por estado. Veja [Máquina de estados](docs/agent-state-machine.md) e o [exemplo Telco](examples/telco-state-machine/README.md).
- **Oracle agent logs:** grava e consulta logs estruturados em JSON nativo no Oracle Database.
- **RAG Oracle:** textos são divididos em trechos, vetorizados por um modelo ONNX no banco e pesquisados por distância cosseno, com filtro por cliente e projeto.

O diagrama e os contratos estão em [Arquitetura](docs/architecture.md). As etapas de construção do banco e da API estão em [Oracle RAG](docs/oracle-rag.md). O uso de modelos e as limitações estão em [Modelos, segurança e operação](docs/operation.md). A persistência e a consulta estão em [Logs no Oracle](docs/oracle-agent-logs.md) e [Memória no Oracle](docs/oracle-agent-memory.md).

## Instalação dos nodes

Requisitos: Node.js **20.19 ou superior**, Node-RED e um endpoint de modelo compatível. Para usar o RAG, é necessário implantar o serviço Oracle descrito na documentação ou fornecer uma API que implemente o mesmo contrato.

```sh
git clone https://github.com/mcloh/oci-agent-framework-nodered.git
cd ~/.node-red
npm install /caminho/para/oci-agent-framework-nodered
```

Reinicie o Node-RED. Na paleta **AI**, adicione **AI agent** e, conforme necessário, **RAG search**, **RAG ingest**, **Remote MCP server**, **Local MCP server**, **MCP tool**, **MCP tool response** e **Remote agent**. O prompt, os modelos, a memória, os guardrails e o serviço RAG são configurações compartilháveis.

## Primeiro fluxo

1. Configure um **AI agent** com prompt, modelo e guardrails. Opcionalmente, configure memória e selecione servidores MCP.
2. Para RAG, configure a URL base HTTPS da API e o token no serviço RAG. Adicione **RAG search**, definindo cliente, projeto e consulta como valor fixo ou propriedade de `msg`.
3. Para MCP remoto, configure o **Remote MCP server** com endpoint e ferramentas autorizadas. Para MCP local, conecte **MCP tool → Function/HTTP request/Subflow → MCP tool response** e selecione as tools no **Local MCP server**.
4. Para A2A, adicione **Remote agent** para cada endpoint remoto e/ou outros **AI agent** locais. Informe a descrição de cada especialista.
5. Na configuração do Agent coordenador, selecione o RAG, os servidores MCP e os agentes A2A. As referências são feitas no editor; não são necessários fios entre esses componentes.
6. Conecte a entrada e a saída do Agent ao fluxo. Para memória, configure o node de memória e a origem da sessão; em HTTP, uma opção é ler `X-Session-Id`.
7. Para controle explícito de estado, configure o campo **Estados (JSON)** do Agent coordenador. Defina estados, eventos, ferramentas permitidas e, se necessário, persistência Oracle conforme [Máquina de estados](docs/agent-state-machine.md).

O texto de entrada padrão é `msg.payload`; a resposta também chega em `msg.payload`. Resultados da busca ficam em `msg.rag.documents`, e consumo informado pelos provedores fica em `msg.agent.usage` e `msg.agent.guardrailsUsage` nas execuções bem-sucedidas. O registro operacional fica em `msg.agentLog`. Erros são encaminhados ao node **Catch**.

## RAG REST

O node **RAG ingest** envia `client`, `project`, `source`, `title` e `content`. O node **RAG search** envia `client`, `project`, `text` e `limit`; os resultados aparecem em `msg.rag.documents`. A API usa `POST /rag/v1/ingest` e `POST /rag/v1/search` dentro do caminho ORDS do schema, autenticados pelo header `X-API-Key`.

O token da implementação de referência é **compartilhado entre segmentos**: qualquer portador pode acessar qualquer combinação cliente/projeto. O filtro por escopo não é autorização. Proteja o endpoint e aplique controle de acesso por identidade antes de usá-lo com usuários ou dados não confiáveis.

## Testes

```sh
npm install
npm test
```

Os testes usam dublês e servidores MCP e A2A locais; não precisam de credenciais nem de serviços externos. A implantação deve ser validada no ambiente e com os provedores escolhidos.

## Licença

Nenhuma licença de código aberto foi definida para este repositório. Todos os direitos permanecem reservados até indicação de uma licença pelo titular.

O [painel de observabilidade](docs/oracle-agent-logs.md#painel-de-observabilidade) oferece uma página única para consultar e inspecionar traces armazenados no Oracle.

## Console Agenteze

Integração com a Console Agenteze (traces autenticados, tokens de execução em MCP/RAG, manifesto de versão): [docs/agenteze-console.md](docs/agenteze-console.md).
