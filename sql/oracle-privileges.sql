-- Executar como ADMIN depois de criar o schema RAG_OWNER e instalar o modelo.
-- Não conceder acesso direto às tabelas ou ao pacote para usuários não confiáveis.
GRANT SELECT ON MINING MODEL ADMIN.ALL_MINILM_L12_V2 TO RAG_OWNER;
GRANT EXECUTE ON DBMS_VECTOR_CHAIN TO RAG_OWNER;
