# Sessões e memória persistente no Oracle

O Agent pode usar uma configuração de memória volátil ou Oracle. No editor, crie ou edite **Memória**, escolha **Oracle persistente** e selecione uma conexão **Oracle Database** autenticada como `AGENT_MEMORY`. Vincule essa configuração ao Agent e configure a origem de sessão. O mesmo identificador de sessão recupera o histórico desse agente; agentes e instâncias de subfluxo têm históricos independentes. A memória volátil continua disponível para fluxos existentes.

O histórico contém as últimas mensagens de usuário e respostas já processadas pelos guardrails, não prompts de sistema nem resultados intermediários de ferramentas. O limite é arredondado para baixo até um número par, mínimo dois. O identificador da sessão é armazenado como SHA-256; o conteúdo das conversas é armazenado no Oracle como JSON e deve ser protegido de acordo com sua política de dados. A gravação acontece antes da resposta: falhas do banco ou conflitos impedem que uma resposta seja considerada persistida. Revisões otimistas impedem que execuções concorrentes sobrescrevam o histórico; a operação conflitante retorna erro, sem repetição automática de chamadas a ferramentas.

O isolamento baseia-se no ID do node em execução e no hash da sessão, não em autorização de usuários. Preserve IDs ao migrar fluxos; recriar agentes ou instâncias pode iniciar um novo histórico. Quem conhece um ID de sessão válido pode reutilizá-lo se a aplicação não aplicar autenticação e autorização adicionais. A memória não possui expiração automática nem interface de exclusão: configure retenção, exclusão, backups e acesso de acordo com a aplicação. Dados gravados antes de habilitar a opção permanecem voláteis e não são migrados.

Para provisionar em outra instalação, instale `scripts/requirements.txt` e informe `ORACLE_ADMIN_USER`, `ORACLE_ADMIN_PASSWORD`, `ORACLE_CONNECT_STRING`, `ORACLE_WALLET_DIR`, `ORACLE_WALLET_PASSWORD` e `AGENT_MEMORY_DB_PASSWORD`; execute `python scripts/provision-agent-memory.py`. O script cria o schema, quota de 256 MB, tabela JSON e índice, sem substituir schema existente. DDL Oracle realiza commits implícitos; em falha parcial verifique os objetos antes de repetir. Guarde as credenciais no armazenamento seguro e configure a wallet no Node-RED. Em caso de indisponibilidade do Oracle, a execução com memória persistente falha sem fallback silencioso.

## Arquitetura e implementação

```mermaid
sequenceDiagram
    participant Cliente
    participant Agent as AI agent / harness
    participant Memoria as Configuração agent-memory
    participant Oracle as Oracle AGENT_MEMORY
    participant Modelo as Modelo e ferramentas
    Cliente->>Agent: mensagem + identificador de sessão
    Agent->>Memoria: resolver armazenamento e limite
    Agent->>Oracle: consultar por agent_id + SHA-256(sessão)
    Oracle-->>Agent: histórico JSON + revisão
    Agent->>Modelo: entrada e histórico limitado
    Modelo-->>Agent: resposta após guardrails
    Agent->>Oracle: inserir ou atualizar com revisão esperada
    Oracle-->>Agent: confirmação ou conflito
    Agent-->>Cliente: resposta após persistência
```

O node de configuração `agent-memory` define o armazenamento (`volatile` ou `oracle`), o limite de mensagens e, para Oracle, uma referência ao node de configuração `oracle-db-config`. O Agent resolve a sessão a partir do modo escolhido no editor: `msg.agentSessionId`, header HTTP ou propriedade de `msg`. Para header e propriedade, use um identificador aleatório de 32 a 128 caracteres alfanuméricos, hífen ou sublinhado. A entrada A2A fornece seu contexto de sessão ao Agent.

A conexão utiliza node-oracledb Thin, wallet mTLS e pool compartilhado do node Oracle. O histórico é carregado antes da chamada ao modelo e gravado depois de uma resposta aprovada pelos guardrails. A implementação está em [agent-framework.js](../nodes/agent-framework.js), no editor [agent-framework.html](../nodes/agent-framework.html) e no adaptador [oracle-agent-memory.js](../lib/oracle-agent-memory.js). A memória é configurada no Agent; não é necessário adicionar um node de gravação ao fluxo.

A tabela `AGENT_SESSIONS`, definida em [oracle-agent-memory-schema.sql](../sql/oracle-agent-memory-schema.sql), contém:

| Coluna | Finalidade |
| --- | --- |
| `AGENT_ID`, `SESSION_HASH` | Chave primária por instância do agente e hash SHA-256 da sessão. |
| `HISTORY` | Array JSON nativo de mensagens `user` e `assistant`. |
| `REVISION` | Revisão para detectar gravações concorrentes. |
| `CREATED_AT`, `UPDATED_AT` | Datas de criação e última gravação; índice em `UPDATED_AT` para apoio à gestão de retenção. |

O schema recebe apenas `CREATE SESSION` e `CREATE TABLE`, além de quota de armazenamento. A aplicação usa SQL parametrizado, sem ORDS. Uma sessão ainda inexistente é inserida com revisão 1; atualizações exigem a revisão lida anteriormente. Uma inserção duplicada ou revisão divergente retorna conflito. Chamadas simultâneas à mesma sessão também são recusadas dentro do mesmo node em execução. Como a detecção entre processos ocorre na gravação, efeitos de ferramentas já executadas não são desfeitos se houver conflito.

## Exemplo de configuração

1. Provisione o banco com [provision-agent-memory.py](../scripts/provision-agent-memory.py) e as variáveis indicadas acima; use uma senha que também satisfaça a política do banco.
2. No editor, crie uma configuração **Oracle Database** com usuário `AGENT_MEMORY`, alias TNS, diretório da wallet e suas credenciais.
3. Na configuração **Memória**, selecione **Oracle persistente**, a conexão criada e o número máximo de mensagens.
4. No **AI agent**, selecione essa memória e a origem do identificador de sessão. Para HTTP, por exemplo, escolha **Header HTTP** e `x-session-id`.
5. Envie o mesmo identificador nas chamadas que devem compartilhar o histórico; gere outro para uma conversa independente.

O limite aplica-se às mensagens, em pares usuário/assistente. Após uma mudança do limite, o próximo carregamento usa o limite atual e a próxima gravação reduz o histórico salvo. O Agent mantém seu próprio histórico mesmo quando vários agentes compartilham a configuração de memória.
