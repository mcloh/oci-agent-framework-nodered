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

Filtros opcionais: `from`, `to` (datas ISO 8601), `agentId`, `sessionId`, `status`, `traceId`, `client`, `project` e `limit`. O filtro de agente inclui o agente raiz e os especialistas dos eventos, aceitando o identificador da instância ou o identificador do node no editor em subfluxos. O intervalo inclui execuções que se sobrepõem ao período. Para armazenar escopo, preencha opcionalmente `msg.agentLogScope` com `client`, `project` e/ou `environment`.

```json
{"from":"2026-01-01T00:00:00.000Z","agentId":"id-do-agente","sessionId":"id-da-sessao","limit":20}
```

No fluxo de atendimento, conecte o node de gravação em uma ramificação paralela após o Agent ou subfluxo e trate falhas com Catch. Assim, a resposta não precisa aguardar a gravação; nesse arranjo, uma falha de persistência não impede a resposta e precisa ser monitorada. A gravação captura os eventos presentes no momento em que a mensagem chega ao node.

A função também pode ser consumida diretamente via SQL com binds, por exemplo `SELECT GET_AGENT_LOGS(p_agent_id => :agent_id, p_session_id => :session_id, p_limit => 20) FROM dual`. Datas passadas diretamente à função devem usar UTC com milissegundos, por exemplo `2026-01-01T00:00:00.000Z`.
