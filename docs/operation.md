# Modelos, sessão e operação

## Modelos compatíveis

Configure no node **agent-model** a URL completa do endpoint Chat Completions, o nome do modelo, timeout e chave. Para a OCI Generative AI, use o endpoint OpenAI-compatible e o nome de modelo disponibilizado no seu tenancy e região. `openai.gpt-oss-120b` e `openai.gpt-oss-20b` são exemplos de nomes; disponibilidade, autenticação, parâmetros, custos e formatos devem ser confirmados na sua conta. O mesmo mecanismo pode ser usado com OpenAI ou um gateway compatível.

Para OCI, a URL completa segue o formato abaixo, substituindo `<regiao>` por uma região suportada:

```text
https://inference.generativeai.<regiao>.oci.oraclecloud.com/openai/v1/chat/completions
```

No editor, informe essa URL, o nome do modelo e uma API key apropriada no campo de credencial. O runtime envia a chave como Bearer token. Verifique os requisitos e as opções de autenticação na [documentação OCI Chat Completions](https://docs.oracle.com/en-us/iaas/Content/generative-ai/chat-completions-api.htm); este node não implementa assinatura OCI nativa ou aquisição/renovação de credenciais IAM. A interface Responses API não é implementada por este framework.

O node de guardrails permite selecionar opcionalmente `reasoning_effort` para provedores compatíveis. O classificador envia apenas as categorias ativas e, se a primeira resposta for truncada, repete uma vez com limite de saída maior. Em erro ou resultado inválido, mantém o bloqueio da execução. Quando a avaliação bloqueia ou fica indisponível, o runtime registra somente código, etapa e identificador do agente no log do Node-RED, sem o conteúdo avaliado. Para provedores sem suporte ao parâmetro, deixe o esforço no padrão do modelo.

As credenciais são inseridas nos campos de credenciais do Node-RED e não devem ser colocadas em prompts ou em fluxos exportados. Configure a proteção de credenciais e o acesso ao editor no runtime. A configuração de memória e o acesso ao serviço de modelo não são criados automaticamente.

## Guardrails

Para PII e moderação, selecione separadamente na entrada e na saída: **allow** ignora a categoria, **block** rejeita conteúdo detectado, e **mask** substitui trechos detectados por `[MASKED]`. O padrão é block. Prompt injection na entrada pode ser ativado ou desativado; regras de negócio opcionais bloqueiam violações na entrada e na saída. Escolha um LLM específico de guardrails ou deixe o campo vazio para usar o modelo do agente. Configurações anteriores desativadas são mantidas como allow.

Em **PII ferramentas**, escolha uma política específica para argumentos de ferramentas MCP, HTTP e agentes A2A; por padrão ela segue a ação de PII de saída. A opção allow permite transmitir dados pessoais aos destinos configurados, mantendo independente a máscara da resposta final. Limite ferramentas e destinos aos necessários e garanta autorização para essa transmissão.

A entrada é inspecionada antes do RAG; o contexto recuperado, argumentos e resultados de ferramentas e resposta final também são inspecionados. Em mask, e-mails, CPFs formatados e alguns telefones brasileiros são mascarados localmente antes da chamada ao avaliador. Outros dados podem ser enviados ao LLM avaliador antes da detecção: use um provedor compatível com a política de dados. A detecção e a escolha dos trechos pelo LLM são probabilísticas e não garantem anonimização completa. Falha de rede, timeout ou resposta inválida interrompem a execução. Se houver violação em mask e o avaliador não indicar trechos válidos, o conteúdo inteiro é substituído por `[MASKED]`; caso isso invalide os argumentos JSON de uma ferramenta, a chamada é interrompida. Em fluxos com Catch e HTTP response, violações bloqueadas retornam 403 e falhas de avaliação retornam 503, com payload genérico.

O usuário paga ou consome quota por chamadas adicionais ao modelo de guardrails. A entrada, contexto RAG, argumentos e resultados de ferramentas e saída final podem ser avaliados separadamente. A primeira tentativa solicita até 512 tokens de conclusão. Se o JSON da classificação estiver inválido ou incompleto, é feita uma única nova tentativa; se a primeira resposta tiver sido truncada (`finish_reason=length`), o limite dessa tentativa aumenta para 1536 tokens. Se ela também falhar, a execução é interrompida. O consumo efetivo depende do provedor. O agente não impõe teto de tokens de saída ao modelo principal.

## Sessões por HTTP

Para memória, configure o Agent para ler, por exemplo, `X-Session-Id` e configure o node de memória no agente. Os modos header e propriedade de mensagem aceitam de 32 a 128 caracteres alfanuméricos, hífen ou sublinhado. Um identificador inválido produz erro; no fluxo HTTP, conecte Catch ao HTTP response para devolver o status 400 definido pelo Agent.

Use identificadores aleatórios e exclusivos por sessão. Eles não são uma forma de autenticação. Quem descobrir ou reutilizar um identificador poderá compartilhar seu histórico; o acesso ao endpoint deve ser autenticado e autorizado fora deste mecanismo. Não use dados reais em um endpoint aberto. O modo padrão do Agent mantém compatibilidade com `msg.agentSessionId` fornecido pelo fluxo.

## Integrações e segurança

O MCP aceita HTTPS Streamable HTTP e, opcionalmente, Bearer token. Especifique uma lista explícita de ferramentas permitidas. O Agent obtém os nomes, descrições e parâmetros dessas ferramentas do servidor e os envia ao modelo. A conexão é aberta por execução e encerrada ao final. Agentes locais na mesma execução reutilizam a conexão e a descoberta quando endpoint e credencial são iguais; cada agente continua limitado à própria lista de ferramentas. Uma resposta HTTP 429 do MCP chega ao fluxo como `mcp_rate_limited` e HTTP 429, sem repetição automática de operações. OAuth interativo, stdio e SSE legado não estão implementados. Antes de permitir ferramentas com efeitos externos, implemente autorização e confirmação apropriadas na ferramenta ou em outra camada confiável.

No **RAG search**, informe uma descrição opcional e objetiva do conteúdo e do escopo da fonte. O harness envia essa descrição junto aos trechos recuperados; não há consulta ou chamada ao modelo adicional. A busca continua automática, e `msg.rag.documents` mantém os mesmos resultados.

O limite de mensagens da memória é por sessão. Não há TTL nem limite de sessões; planeje retenção e proteção do context store ou da tabela Oracle, conforme a opção selecionada. Veja [Memória no Oracle](oracle-agent-memory.md). Os logs de debug do Node-RED podem conter mensagens e dados recuperados, dependendo do fluxo. Configure controles de acesso, retenção, monitoramento e recursos externos conforme a implantação.

## Servidor MCP local e ferramentas

O **Remote MCP server** conecta um servidor externo. O **Local MCP server** seleciona nodes **MCP tool** do próprio Node-RED e pode ser selecionado diretamente no Agent, sem conexão HTTP interna. Cada MCP tool define nome, descrição, JSON Schema de entrada e timeout; os argumentos são validados antes da execução.

Monte a ferramenta por fios: **MCP tool → Function, HTTP request ou Subflow → MCP tool response**. O objeto de argumentos chega em `msg.payload`; devolva o resultado em `msg.payload` e preserve `msg._mcp`. Conecte um **Catch → MCP tool response** para comunicar erros. O timeout e o cancelamento encerram a espera; nodes externos já em execução podem não ser interrompidos automaticamente.

O servidor local pode expor opcionalmente um endpoint MCP Streamable HTTP em `/mcp/nome`, protegido por token Bearer de pelo menos 32 caracteres. Configure HTTPS no proxy e forneça acesso somente a clientes autorizados. Os guardrails do Agent são aplicados quando o Agent usa a ferramenta; chamadas externas ao servidor MCP não passam automaticamente pelos guardrails do Agent. Implemente autorização, confirmação e proteção de dados no fluxo da ferramenta e nos serviços de destino.

## Log do fluxo agêntico

Cada execução acrescenta eventos estruturados em `msg.agentLog`. O array inclui horário, `runId`, identificação do Agent, evento, status e, quando aplicável, duração, quantidade de documentos, nome de ferramenta ou modelo e contagem de tokens. As execuções delegadas incluem `parentRunId`, permitindo relacionar os especialistas ao supervisor. O log acompanha a mensagem também em caso de erro tratado pelo Catch.

O registro cobre as etapas observáveis do framework, como sessão, guardrails, RAG, conexão MCP, decisões de ferramenta, modelo, memória, delegação e entrada/saída A2A. Ao chamar uma MCP tool local, o log acompanha sua mensagem e retorna ao log do Agent. Ele não registra automaticamente nodes arbitrários do fluxo nem o raciocínio interno do modelo. Para minimizar exposição, não inclui texto da conversa, prompts, dados recuperados, argumentos, resultados de ferramentas, tokens ou detalhes brutos de erros. Ele não é persistido automaticamente: conecte um Debug ou uma saída de observabilidade conforme a necessidade e a política de retenção.

## Delegação A2A

No painel **Agentes A2A**, o Agent seleciona diretamente outros Agents locais e **Remote agent**. O Agent expõe os agentes selecionados ao modelo como ferramentas, sujeitas aos guardrails. Um Agent local executa sua própria orquestração e recebe uma cópia da mensagem com a tarefa delegada no payload. Em subfluxos, as referências MCP e A2A são resolvidas dentro da instância correspondente. Seus campos de contexto e sessão acompanham a chamada local.

O Remote agent usa endpoint HTTPS JSON-RPC A2A 0.3, nome de ferramenta, descrição e token Bearer opcional. São suportados `message/send`, acompanhamento limitado por `tasks/get` e respostas textuais concluídas. Não há descoberta de Agent Card, OAuth interativo, streaming, arquivos, retomada de `input-required` ou manutenção de contexto remoto entre chamadas. Um timeout não cancela necessariamente a tarefa no servidor.

O runtime recusa ciclos de delegação local, limita a profundidade local a quatro agentes e compartilha um limite de 20 delegações por execução. Esses limites não detectam ciclos internos de serviços remotos. A chamada remota envia a tarefa ao endpoint configurado; avalie previamente autorização, dados, efeitos externos e custos.

## Exposição A2A

Para publicar um agente, conecte **A2A in → AI agent → A2A out** e um **Catch → A2A out** para informar falhas. Configure nome, descrição, caminho `/a2a/nome`, URL pública HTTPS e token Bearer de pelo menos 32 caracteres. O Agent Card fica em `<URL pública>/.well-known/agent-card.json`; opcionalmente, um node pode expor também `/.well-known/agent-card.json` na raiz do domínio.

O servidor usa o SDK oficial A2A e suporta JSON-RPC 0.3 e 1.0, HTTP+JSON 1.0 em `<URL pública>/rest`, Agent Card, operações de tarefas, cancelamento e SSE para eventos de tarefa. As notificações push são habilitadas ao configurar uma lista de URLs HTTPS exatas permitidas; redirecionamentos são recusados. O fluxo recebe `msg.payload` com texto, `msg.a2a` com mensagem e identificadores e deve preservar `msg._a2a` até o A2A out. A resposta textual em `msg.payload` é entregue como artefato. Para conteúdo não textual, o fluxo recebe as partes serializadas e pode processá-las por nodes apropriados; o AI agent do framework é textual.

O `contextId` A2A é convertido em um identificador interno de sessão por endpoint, permitindo continuidade no Agent com memória configurada. O token é compartilhado pelos clientes do endpoint e não identifica usuários individualmente. As tarefas A2A em memória são perdidas no reinício. O histórico conversacional pode ser persistido no Oracle; configure controles de isolamento, auditoria e limites de uso apropriados. O streaming comunica eventos de tarefa e o artefato final; não transmite tokens incrementais do modelo. O A2A out descarta respostas para tarefas canceladas ou expiradas.

## Referências visuais no editor

O editor mostra linhas sólidas com pontos de ancoragem nas bordas entre cada Agent e os nodes referenciados na mesma aba: roxo para agentes A2A, azul para servidores MCP e suas ferramentas locais e verde para RAG search. As linhas acompanham o movimento dos nodes e representam apenas a configuração: não são fios de mensagens. Referências em outras abas permanecem funcionais, mas não são desenhadas.
