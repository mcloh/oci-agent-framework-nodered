# RAG em Oracle AI Database e ORDS

A implementação de referência usa Oracle AI Database com `VECTOR`, `DBMS_VECTOR`, `DBMS_VECTOR_CHAIN`, `DBMS_CLOUD` e ORDS. Os scripts de banco estão em [`sql/`](../sql). A implantação descrita usa `ADMIN` como proprietário do modelo e `RAG_OWNER` como proprietário dos objetos RAG; ajuste os identificadores nos scripts de forma consistente se usar outros schemas.

## Componentes

- `RAG_SCOPES`: combinação única de cliente e projeto.
- `RAG_DOCUMENTS`: documento identificado por fonte única dentro do escopo.
- `RAG_CHUNKS`: texto, metadados e embedding `VECTOR(384, FLOAT32)` de cada trecho.
- `RAG_API.INGEST`: cria o escopo quando necessário, divide texto puro em trechos de até 400 caracteres com sobreposição de 40, gera embeddings no banco e insere os dados em uma transação controlada pelo chamador.
- `RAG_API.SEARCH`: gera o vetor da consulta e retorna até 50 resultados por distância cosseno dentro do escopo.
- ORDS: handlers REST para ingestão e busca, autenticados com um token de aplicação enviado no header `X-API-Key`.

O modelo e o banco devem ser compatíveis com as APIs utilizadas. O serviço espera o modelo Oracle-preparado `ALL_MINILM_L12_V2`, com 384 dimensões. Gere os vetores de consulta e de documentos com o mesmo modelo. O limite de caracteres não garante ausência de truncamento pelo tokenizador. A busca é exata; os scripts não criam índice vetorial nem realizam ingestão de PDF, DOCX ou páginas web.

## 1. Preparar conta e modelo

Crie o schema `RAG_OWNER` em seu banco, com senha forte, `CREATE SESSION` para acesso técnico e quota apropriada no tablespace. Crie e armazene a senha em seu gerenciador de segredos. O valor da quota e os privilégios administrativos devem seguir a política do seu ambiente. **Não grave senhas em SQL, fluxos exportados ou repositórios.**

Por exemplo, em Autonomous Database com tablespace `DATA`, um administrador pode criar a conta com `CREATE USER RAG_OWNER IDENTIFIED BY "<senha-forte>" DEFAULT TABLESPACE DATA QUOTA 500M ON DATA` e conceder `CREATE SESSION TO RAG_OWNER`. Os valores entre sinais de menor e maior são marcadores: substitua-os por valores adequados usando um canal seguro. Não salve o comando preenchido em histórico ou logs; a criação de usuários e a quota podem exigir ajustes e privilégios específicos do ambiente.

Usando uma conta administrativa, disponibilize o arquivo `all_MiniLM_L12_v2.onnx` preparado para Oracle em uma URL HTTPS autorizada. A [documentação Oracle](https://docs.oracle.com/en/database/oracle/oracle-database/26/vecse/sql-quick-start-using-vector-embedding-model-uploaded-database.html) descreve o modelo pré-preparado. Em um cliente SQL que suporte binds, atribua a URL a `:model_url` e execute [`oracle-model.sql`](../sql/oracle-model.sql) como `ADMIN`. O exemplo usa `credential_name => NULL`, adequado a URL pública ou pré-autenticada; para um bucket privado, adapte-o para usar uma credencial DBMS_CLOUD apropriada.

Antes de executar, verifique se o modelo `ADMIN.ALL_MINILM_L12_V2` e o arquivo homônimo em `DATA_PUMP_DIR` já existem. O script não remove modelos e pode sobrescrever um arquivo de destino dependendo do comportamento do serviço. Nunca publique uma URL pré-autenticada ou sua chave em documentação ou logs.

Depois execute [`oracle-privileges.sql`](../sql/oracle-privileges.sql) como `ADMIN`. Ele concede a `RAG_OWNER` acesso de leitura ao modelo específico e execução de `DBMS_VECTOR_CHAIN`.

## 2. Criar schema lógico e pacote

Execute [`oracle-rag-schema.sql`](../sql/oracle-rag-schema.sql) como administrador com permissão para criar objetos em `RAG_OWNER`. O script cria as tabelas e restrições; não é idempotente e não deve ser executado sobre tabelas existentes sem uma migração planejada.

Execute [`oracle-rag-api.sql`](../sql/oracle-rag-api.sql) com permissão para criar o pacote em `RAG_OWNER`. Ele contém especificação e corpo separados por `/`, no formato de clientes SQL compatíveis com SQL*Plus. Verifique erros de compilação antes de prosseguir. O script usa `CREATE OR REPLACE PACKAGE`: revise qualquer pacote de mesmo nome antes de executá-lo.

Os dados são filtrados por cliente e projeto nas consultas do pacote; isso não é autorização por linha. Não conceda acesso direto às tabelas nem `EXECUTE` no pacote a usuários que não possam acessar todos os segmentos.

## 3. Configurar token e ORDS

Gere um token aleatório forte e guarde-o em um gerenciador de segredos. Como `RAG_OWNER`, crie a tabela de hashes e insira o hash usando o bind `:api_token` conforme [`oracle-auth-table.sql`](../sql/oracle-auth-table.sql). Não escreva o token em arquivos SQL. A tabela guarda apenas SHA-256 do token; a segurança depende de um token com alta entropia, TLS e proteção do segredo no cliente.

Como administrador, habilite o schema no ORDS com [`oracle-ords-enable.sql`](../sql/oracle-ords-enable.sql). Para criação dos handlers, instale `oracledb` em um ambiente Python isolado e informe as variáveis `RAG_DB_USER`, `RAG_DB_PASSWORD`, `RAG_DB_DSN` e, se usar wallet, `RAG_WALLET_DIR` e `RAG_WALLET_PASSWORD`. Execute como `RAG_OWNER`:

```sh
python scripts/install-ords.py
```

O instalador cria o módulo `rag.agent.v1` como **NOT_PUBLISHED** e recusa substituir um módulo existente. Revise as permissões, o token e as regras de rede antes de publicar. Para publicar, conectado como `RAG_OWNER`:

```sql
BEGIN
  ORDS.PUBLISH_MODULE(p_module_name => 'rag.agent.v1', p_status => 'PUBLISHED');
END;
/
COMMIT;
```

A opção `p_auto_rest_auth` protege o catálogo de metadados do schema; ela não substitui o controle do handler. As requisições dos handlers são verificadas pelo token da aplicação. Para despublicar, use o mesmo procedimento com `NOT_PUBLISHED`.

## 4. Contrato REST

A URL base depende do domínio ORDS da instalação e do mapeamento configurado; por exemplo, `https://<host>/ords/ragagent/rag/v1/`. Use HTTPS e o header `X-API-Key` em todas as chamadas. Não coloque o token na URL.

**`POST ingest`**, com `Content-Type: application/json`:

```json
{"client":"cliente-exemplo","project":"projeto-exemplo","source":"manual-v1","title":"Manual","content":"Conteúdo textual do documento."}
```

A resposta bem-sucedida tem HTTP 201 e inclui `document_id` e `chunks`. A fonte é única por cliente/projeto: repetição retorna conflito HTTP 409. O serviço aceita texto puro com até 1.000.000 de caracteres e confirma a transação em caso de sucesso.

**`POST search`**:

```json
{"client":"cliente-exemplo","project":"projeto-exemplo","text":"Qual é o assunto do manual?","limit":5}
```

A resposta tem `results`, com documento, fonte, título, trecho e distância. O limite permitido é de 1 a 50 e a consulta aceita até 400 caracteres. Token ausente ou inválido retorna 401; erros de validação explícitos retornam 400. Falhas não classificadas retornam 500 com mensagem genérica.

A API de referência tem um único token compartilhado. Ela **não autentica cada cliente ou projeto**: qualquer portador do token pode acessar todos os segmentos. Restrinja a rede e coloque uma camada de autenticação e autorização por escopo à frente do serviço quando isso for necessário. O token não equivale a uma política de isolamento por tenant.
