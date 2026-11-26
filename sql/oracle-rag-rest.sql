-- ORDS handler source templates; installation uses bind variables for metadata.
-- Token validation is performed before parsing or invoking business operations.
DECLARE
  v_body CLOB := :body_text;
  v_request JSON_OBJECT_T;
  v_result CLOB;
  v_content CLOB;
  v_limit NUMBER;
  v_offset PLS_INTEGER := 1;
  v_ok NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_ok FROM RAG_OWNER.RAG_API_AUTH
    WHERE TOKEN_HASH = STANDARD_HASH(:app_token, 'SHA256') AND ENABLED = 1;
  IF v_ok = 0 THEN
    :status_code := 401;
    OWA_UTIL.MIME_HEADER('application/json', FALSE); OWA_UTIL.HTTP_HEADER_CLOSE;
    HTP.P('{"error":"unauthorized"}'); RETURN;
  END IF;
  v_request := JSON_OBJECT_T.PARSE(v_body);
  IF :operation = 'ingest' THEN
    v_content := v_request.GET_CLOB('content');
    v_result := RAG_OWNER.RAG_API.INGEST(v_request.GET_STRING('client'), v_request.GET_STRING('project'), v_request.GET_STRING('source'), v_request.GET_STRING('title'), v_content);
    COMMIT;
    :status_code := 201;
  ELSE
    v_limit := CASE WHEN v_request.HAS('limit') THEN v_request.GET_NUMBER('limit') ELSE 5 END;
    v_result := RAG_OWNER.RAG_API.SEARCH(v_request.GET_STRING('client'), v_request.GET_STRING('project'), v_request.GET_STRING('text'), v_limit);
    :status_code := 200;
  END IF;
  OWA_UTIL.MIME_HEADER('application/json', FALSE); OWA_UTIL.HTTP_HEADER_CLOSE;
  WHILE v_offset <= DBMS_LOB.GETLENGTH(v_result) LOOP
    HTP.PRN(DBMS_LOB.SUBSTR(v_result, 4000, v_offset)); v_offset := v_offset + 4000;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  ROLLBACK;
  :status_code := CASE WHEN SQLCODE = -1 THEN 409 WHEN SQLCODE BETWEEN -20004 AND -20001 THEN 400 ELSE 500 END;
  OWA_UTIL.MIME_HEADER('application/json', FALSE); OWA_UTIL.HTTP_HEADER_CLOSE;
  HTP.P('{"error":"request_failed"}');
END;
