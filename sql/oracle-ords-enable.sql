-- Executar como ADMIN. A habilitação do schema e do endpoint é uma ação pública
-- conforme a rede do banco; o módulo só será publicado no instalador específico.
BEGIN
  ORDS.ENABLE_SCHEMA(
    p_enabled => TRUE,
    p_schema => 'RAG_OWNER',
    p_url_mapping_type => 'BASE_PATH',
    p_url_mapping_pattern => 'ragagent',
    p_auto_rest_auth => TRUE
  );
END;
/
COMMIT;
