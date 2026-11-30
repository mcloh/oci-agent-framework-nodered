# Integração com a Console Agenteze (contrato v1)

A partir da versão 0.15.0 o framework implementa o lado runtime do contrato Console ↔ runtime v1. A especificação canônica está no repositório da Console (`docs/contrato-runtime-v1.md`). A cópia dos esquemas e das fixtures fica em `contract/agenteze-v1/` e é conferida por `test/agenteze.test.js`.

## Nodes

| Node | Função |
|---|---|
| `agenteze-project` (configuração) | URL da Console e credencial do runtime (credencial cifrada do Node-RED). A Console deriva cliente e projeto dessa credencial. |
| `agenteze-trace` | Envia `msg.agentLog` (`buildTrace`) à Console. Substitui o `oracle-agent-logs` de gravação quando os traces são da Console. `msg.agentLogScope` é ignorado pela Console. |

## MCP e RAG pela Console

- **Remote MCP server:** com *Projeto Agenteze* e *Destino* preenchidos, o Agent pede à Console um token de execução curto (`aud` = destino) e se conecta ao proxy MCP da Console. O endpoint e o token Bearer do próprio node deixam de ser usados.
- **Serviço RAG:** com *Projeto Agenteze* e *Destino* preenchidos, a consulta passa pelo proxy RAG da Console com Bearer de execução. Cliente e projeto passam a ser impostos pela Console, e a `X-API-Key` sai do runtime.
- **Tokens:** valem para uma execução raiz e são compartilhados com os agentes filhos locais. Cada token é emitido em nome do agente raiz, ou seja, o template do `ai-agent`, que precisa estar cadastrado na Console.
- **Negação por política:** a Console responde com o erro JSON-RPC `-32003`. O Agent devolve ao modelo uma recusa `policy_denied` sem executar a ferramenta e registra `tool.invoke/rejected`. Falhas de token (HTTP 401) encerram a execução, ou seja, falham fechado.

## Manifesto

`node scripts/agenteze-manifest.js flows.json <id do ai-agent>` imprime o hash do manifesto v1. É o mesmo algoritmo e o mesmo resultado da Console, que gera o manifesto pela Admin API.

## Eventos

Os eventos `model/completed` e `guardrails.*` com `usage` agora trazem `model`. Isso permite à Console atribuir custo por modelo.
