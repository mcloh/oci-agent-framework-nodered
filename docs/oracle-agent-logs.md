# Logs de agentes no Oracle Database

O node **Oracle agent logs** usa node-oracledb Thin com mTLS e a wallet do Oracle Database. Ele grava um documento JSON por execução e consulta a função SQL `GET_AGENT_LOGS`. Não é necessário ativar a interface MongoDB nem alterar a configuração de rede do banco.

## Modelo e segurança

O schema Oracle é `AGENT_LOGS`; a tabela `AGENT_LOG_TRACES` armazena metadados indexados e uma coluna `DOCUMENT` do tipo JSON nativo. O contrato do documento está em [agent-logs.schema.json](../schemas/agent-logs.schema.json). Cada documento inclui a versão do schema, identificadores de execução e mensagem, início/fim em UTC, estado, origem, identificador do agente, escopo opcional, eventos e métricas de tokens. Eventos de especialistas preservam `parentRunId`.

O identificador da sessão é armazenado como SHA-256, não em texto. Em chamadas A2A, o identificador para consulta é o `contextId` do cliente; em HTTP, é o identificador informado no header de sessão. Os documentos são construídos a partir de uma lista de campos operacionais permitidos: conteúdo da conversa, prompts, dados recuperados, argumentos e resultados de ferramentas, credenciais e mensagens brutas de erro não são persistidos. Identificadores, nomes de agentes, ferramentas e modelos continuam sendo metadados potencialmente sensíveis.

A função aceita filtros, mas os filtros não são autorização por usuário, cliente ou projeto. Restrinja o acesso à credencial e coloque autenticação e autorização adequadas antes de publicar uma API ou painel. Configure retenção, backup e exclusão conforme sua política; não há TTL automático.

## Provisionamento

Requer Oracle AI Database 23ai/26ai, usuário administrador autorizado, wallet e Python com `oracledb` (`scripts/requirements.txt`). Em uma implantação nova, configure no ambiente `ORACLE_ADMIN_USER`, `ORACLE_ADMIN_PASSWORD`, `ORACLE_CONNECT_STRING` (alias TNS), `ORACLE_WALLET_DIR`, `ORACLE_WALLET_PASSWORD` e `AGENT_LOGS_DB_PASSWORD`. Execute `python scripts/provision-agent-logs.py`. O script não substitui um usuário existente. SQL DDL realiza commits implícitos: se houver falha parcial, verifique os objetos antes de repetir.

A conta `AGENT_LOGS` recebe `CREATE SESSION`, `CREATE TABLE`, `CREATE PROCEDURE` e quota de 256 MB em DATA; os scripts criam a tabela, índices e função. Ajuste quota e privilégios conforme a implantação. A wallet precisa estar em uma pasta privada acessível ao processo Node-RED; armazene senha e senha da wallet como credenciais criptografadas do Node-RED, sem colocá-las em fluxos exportados.

## Node-RED

Configure **Oracle Database** com usuário, alias TNS, pasta da wallet e credenciais. O node **Oracle agent logs** tem duas operações:

- **Gravar:** recebe `msg.agentLog`, preserva `msg.payload` e retorna metadados em `msg.agentLogStore`. A gravação é idempotente pelo `traceId`: uma repetição atualiza a mesma execução.
- **Consultar:** recebe filtros em `msg.logQuery` e devolve os documentos em `msg.agentLogStore.documents`, preservando `msg.payload`. Limite padrão 50 e máximo 200.

Para registrar também execuções interrompidas, conecte a saída do **Catch** que recebe os erros do Agent ao mesmo gravador usado pela saída normal. Mantenha um Catch separado e sem saída para erros exclusivos do gravador, evitando que uma falha de observabilidade interfira no atendimento ou cause um ciclo. O trace inclui status `error` ou `blocked`, etapa e códigos de diagnóstico reconhecidos, sem mensagens brutas de exceção ou conteúdo da conversa.

Filtros opcionais: `from`, `to` (datas ISO 8601), `agentId`, `sessionId`, `status`, `traceId`, `client`, `project` e `limit`. O filtro de agente inclui o agente raiz e os especialistas dos eventos, aceitando o identificador da instância ou o identificador do node no editor em subfluxos. O intervalo inclui execuções que se sobrepõem ao período. Para armazenar escopo, preencha opcionalmente `msg.agentLogScope` com `client`, `project` e/ou `environment`.

```json
{"from":"2026-01-01T00:00:00.000Z","agentId":"id-do-agente","sessionId":"id-da-sessao","limit":20}
```

No fluxo de atendimento, conecte o node de gravação em uma ramificação paralela após o Agent ou subfluxo e trate falhas com Catch. Assim, a resposta não precisa aguardar a gravação; nesse arranjo, uma falha de persistência não impede a resposta e precisa ser monitorada. A gravação captura os eventos presentes no momento em que a mensagem chega ao node.

A função também pode ser consumida diretamente via SQL com binds, por exemplo `SELECT GET_AGENT_LOGS(p_agent_id => :agent_id, p_session_id => :session_id, p_limit => 20) FROM dual`. Datas passadas diretamente à função devem usar UTC com milissegundos, por exemplo `2026-01-01T00:00:00.000Z`.

## Painel de observabilidade

O arquivo [observabilidade.html](../web/observabilidade.html) é uma página única, sem dependências externas, com resumo da amostra consultada, filtros por período, agente, sessão, interação, status, cliente e projeto e inspeção cronológica dos eventos e metadados. A hierarquia entre execuções é indicada pelo recuo na linha do tempo. Os contadores e a latência são calculados apenas sobre os documentos retornados, limitados aos mais recentes (até 200); não representam agregações de todo o banco. O painel não exibe conversas ou argumentos de ferramentas, pois esses dados não fazem parte do registro persistido.

Para implantar no Node-RED, copie o HTML ao diretório `/data` e monte estes fluxos:

1. `HTTP in (GET /observabilidade) → file in (/data/observabilidade.html, UTF-8) → HTTP response` com `Content-Type: text/html; charset=utf-8`.
2. `HTTP in (POST /api/agent-logs) → Agent logs access → Oracle agent logs (Consultar) → function → HTTP response`. Configure no node de acesso um token aleatório com pelo menos 32 caracteres, armazenado como credencial do Node-RED. A function deve definir `msg.payload = { documents: msg.agentLogStore.documents }; return msg;`.
3. Conecte a segunda saída do **Agent logs access** diretamente ao HTTP response. Ela devolve HTTP 401 se o token for inválido e 400 se os filtros forem inválidos. Conecte um Catch restrito ao node Oracle a uma function que retorne HTTP 503 com erro genérico e, em seguida, ao HTTP response. Configure `Cache-Control: no-store` na resposta.

A API recebe os mesmos filtros documentados acima no corpo JSON de um POST, com `Authorization: Bearer <token>`. O HTML solicita o token e o mantém somente no `sessionStorage` da aba; os filtros de sessão trafegam no corpo da requisição, não na URL. Use HTTPS. Este token é compartilhado e concede acesso aos logs disponíveis ao schema; não oferece autenticação individual nem isolamento por cliente/projeto. Para uso multiusuário, acrescente autenticação e autorização por usuário e escopo antes da API. Não exponha o token em fluxos exportados ou documentação.
