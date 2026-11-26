-- Executar como RAG_OWNER. Armazene apenas o hash de um token aleatório forte.
CREATE TABLE RAG_API_AUTH (
  TOKEN_HASH RAW(32) PRIMARY KEY,
  ENABLED NUMBER(1) DEFAULT 1 NOT NULL CHECK (ENABLED IN (0,1))
);
-- Em cliente que suporta binds, atribua o token a :api_token sem registrá-lo
-- e execute a inserção abaixo; nunca substitua o bind pelo token no arquivo.
INSERT INTO RAG_API_AUTH (TOKEN_HASH)
VALUES (STANDARD_HASH(:api_token, 'SHA256'));
COMMIT;
