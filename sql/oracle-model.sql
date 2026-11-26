-- Execute como dono do modelo (por exemplo, ADMIN).
-- Atribua ao bind :model_url a URL HTTPS autorizada para o arquivo ONNX
-- all_MiniLM_L12_v2.onnx preparado para Oracle. Não inclua credenciais no SQL.
-- Confirme antes que o modelo e o arquivo de destino não existem: esta rotina
-- não faz DROP de modelo nem administra a substituição do arquivo existente.
BEGIN
  DBMS_CLOUD.GET_OBJECT(
    credential_name => NULL,
    directory_name => 'DATA_PUMP_DIR',
    object_uri => :model_url
  );
END;
/
BEGIN
  DBMS_VECTOR.LOAD_ONNX_MODEL(
    directory => 'DATA_PUMP_DIR',
    file_name => 'all_MiniLM_L12_v2.onnx',
    model_name => 'ALL_MINILM_L12_V2'
  );
END;
/
