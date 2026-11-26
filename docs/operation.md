# Modelos, sessão e operação

## Modelos compatíveis

Configure no node **agent-model** a URL completa do endpoint Chat Completions, o nome do modelo, timeout e chave. Para a OCI Generative AI, use o endpoint OpenAI-compatible e o nome de modelo disponibilizado no seu tenancy e região. `openai.gpt-oss-120b` e `openai.gpt-oss-20b` são exemplos de nomes; disponibilidade, autenticação, parâmetros, custos e formatos devem ser confirmados na sua conta. O mesmo mecanismo pode ser usado com OpenAI ou um gateway compatível.

Para OCI, a URL completa segue o formato abaixo, substituindo `<regiao>` por uma região suportada:

```text
https://inference.generativeai.<regiao>.oci.oraclecloud.com/openai/v1/chat/completions
```

No editor, informe essa URL, o nome do modelo e uma API key apropriada no campo de credencial. O runtime envia a chave como Bearer token. Verifique os requisitos e as opções de autenticação na [documentação OCI Chat Completions](https://docs.oracle.com/en-us/iaas/Content/generative-ai/chat-completions-api.htm); este node não implementa assinatura OCI nativa ou aquisição/renovação de credenciais IAM. A interface Responses API não é implementada por este framework.

As credenciais são inseridas nos campos de credenciais do Node-RED e não devem ser colocadas em prompts ou em fluxos exportados. Configure a proteção de credenciais e o acesso ao editor no runtime. A configuração de memória e o acesso ao serviço de modelo não são criados automaticamente.

## Guardrails

Por padrão estão ativos PII de entrada e saída, moderação de entrada e saída e prompt injection de entrada. Cada item pode ser desativado individualmente. Uma instrução opcional de regras de negócio é aplicada nas avaliações de entrada e saída. Escolha um LLM específico de guardrails ou deixe o campo vazio para usar o modelo do agente.

O LLM avaliador deve responder ao formato JSON esperado. Falha de rede, timeout, resposta inválida ou recusa sem JSON bloqueiam a execução. Quando o fluxo usa Catch e HTTP response, bloqueios retornam 403 e falhas de avaliação 503 com payload genérico. A avaliação transmite o texto ao LLM de guardrails, inclusive dados que ele poderá classificar como PII; use um provedor compatível com a política de dados. A classificação não anonimiza conteúdo, não detecta todos os casos e pode gerar falsos positivos.

O usuário paga ou consome quota por chamadas adicionais ao modelo de guardrails. A entrada, contexto RAG, argumentos e resultados de ferramentas e saída final podem ser avaliados separadamente. Cada avaliação solicita até 512 tokens de conclusão; o consumo efetivo depende do provedor. O agente não impõe teto de tokens de saída ao modelo principal.

## Sessões por HTTP

Para memória, configure o Agent para ler, por exemplo, `X-Session-Id` e configure o node de memória no agente. Os modos header e propriedade de mensagem aceitam de 32 a 128 caracteres alfanuméricos, hífen ou sublinhado. Um identificador inválido produz erro; no fluxo HTTP, conecte Catch ao HTTP response para devolver o status 400 definido pelo Agent.

Use identificadores aleatórios e exclusivos por sessão. Eles não são uma forma de autenticação. Quem descobrir ou reutilizar um identificador poderá compartilhar seu histórico; o acesso ao endpoint deve ser autenticado e autorizado fora deste mecanismo. Não use dados reais em um endpoint aberto. O modo padrão do Agent mantém compatibilidade com `msg.agentSessionId` fornecido pelo fluxo.

## Integrações e segurança

O MCP aceita HTTPS Streamable HTTP e, opcionalmente, Bearer token. Especifique uma lista explícita de ferramentas permitidas. A conexão é aberta por execução e encerrada ao final. OAuth interativo, stdio e SSE legado não estão implementados. Antes de permitir ferramentas com efeitos externos, implemente autorização e confirmação apropriadas na ferramenta ou em outra camada confiável.

O limite de mensagens da memória é por sessão. Não há TTL nem limite de sessões; planeje retenção e proteção do context store. Os logs de debug do Node-RED podem conter mensagens e dados recuperados, dependendo do fluxo. Configure controles de acesso, retenção, monitoramento e recursos externos conforme a implantação.

## Delegação A2A

No painel **Agentes A2A**, o Agent seleciona diretamente outros Agents locais e **Remote agent**. O Agent expõe os agentes selecionados ao modelo como ferramentas, sujeitas aos guardrails. Um Agent local executa sua própria orquestração e recebe uma cópia da mensagem com a tarefa delegada no payload. Seus campos de contexto e sessão acompanham a chamada local. Referências antigas a gateways continuam executáveis; ao editar um Agent, referências legadas resolvidas são incorporadas à seleção direta. Quando há referências legadas não resolvidas, elas são preservadas e o editor apresenta um aviso para revisão.

O Remote agent usa endpoint HTTPS JSON-RPC A2A 0.3, nome de ferramenta, descrição e token Bearer opcional. São suportados `message/send`, acompanhamento limitado por `tasks/get` e respostas textuais concluídas. Não há descoberta de Agent Card, OAuth interativo, streaming, arquivos, retomada de `input-required` ou manutenção de contexto remoto entre chamadas. Um timeout não cancela necessariamente a tarefa no servidor.

O runtime recusa ciclos de delegação local, limita a profundidade local a quatro agentes e compartilha um limite de 20 delegações por execução. Esses limites não detectam ciclos internos de serviços remotos. A chamada remota envia a tarefa ao endpoint configurado; avalie previamente autorização, dados, efeitos externos e custos.
