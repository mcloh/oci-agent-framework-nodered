CREATE OR REPLACE FUNCTION get_agent_logs (
  p_from       IN VARCHAR2 DEFAULT NULL,
  p_to         IN VARCHAR2 DEFAULT NULL,
  p_agent_id   IN VARCHAR2 DEFAULT NULL,
  p_session_id IN VARCHAR2 DEFAULT NULL,
  p_status     IN VARCHAR2 DEFAULT NULL,
  p_trace_id   IN VARCHAR2 DEFAULT NULL,
  p_client     IN VARCHAR2 DEFAULT NULL,
  p_project    IN VARCHAR2 DEFAULT NULL,
  p_limit      IN NUMBER DEFAULT 50
) RETURN CLOB AUTHID DEFINER IS
  l_result CLOB;
  l_session_hash VARCHAR2(64);
  l_limit PLS_INTEGER := NVL(p_limit, 50);
BEGIN
  IF l_limit < 1 OR l_limit > 200 THEN
    raise_application_error(-20001, 'Limite deve estar entre 1 e 200');
  END IF;
  IF p_from IS NOT NULL AND NOT REGEXP_LIKE(p_from, '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$') THEN
    raise_application_error(-20002, 'Timestamp inicial deve estar em UTC ISO 8601 com milissegundos');
  END IF;
  IF p_to IS NOT NULL AND NOT REGEXP_LIKE(p_to, '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$') THEN
    raise_application_error(-20003, 'Timestamp final deve estar em UTC ISO 8601 com milissegundos');
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from > p_to THEN
    raise_application_error(-20004, 'Período inválido');
  END IF;
  IF p_session_id IS NOT NULL THEN
    SELECT LOWER(RAWTOHEX(STANDARD_HASH(p_session_id, 'SHA256'))) INTO l_session_hash FROM dual;
  END IF;
  SELECT COALESCE(JSON_ARRAYAGG(document ORDER BY started_at DESC, trace_id DESC RETURNING CLOB), TO_CLOB('[]')) INTO l_result
  FROM (
    SELECT t.document, t.started_at, t.trace_id
    FROM agent_log_traces t
    WHERE (p_from IS NULL OR t.ended_at >= p_from)
      AND (p_to IS NULL OR t.started_at <= p_to)
      AND (p_agent_id IS NULL OR t.agent_id = p_agent_id OR JSON_EXISTS(t.document, '$.events[*]?(@.agent.id == $agentId)' PASSING p_agent_id AS "agentId") OR JSON_EXISTS(t.document, '$.events[*]?(@.agent.templateId == $agentId)' PASSING p_agent_id AS "agentId"))
      AND (l_session_hash IS NULL OR t.session_hash = l_session_hash)
      AND (p_status IS NULL OR t.status = p_status)
      AND (p_trace_id IS NULL OR t.trace_id = p_trace_id)
      AND (p_client IS NULL OR t.client_name = p_client)
      AND (p_project IS NULL OR t.project_name = p_project)
    ORDER BY t.started_at DESC, t.trace_id DESC
    FETCH FIRST l_limit ROWS ONLY
  );
  RETURN l_result;
END;
