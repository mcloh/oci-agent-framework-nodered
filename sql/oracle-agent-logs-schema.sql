-- Execute como AGENT_LOGS em Oracle AI Database 23ai/26ai.
-- Uma linha por execução; os eventos completos ficam no documento JSON nativo.
CREATE TABLE agent_log_traces (
  trace_id       VARCHAR2(128 CHAR) PRIMARY KEY,
  started_at     VARCHAR2(24 CHAR) NOT NULL,
  ended_at       VARCHAR2(24 CHAR) NOT NULL,
  agent_id       VARCHAR2(200 CHAR),
  session_hash   VARCHAR2(64 CHAR),
  status         VARCHAR2(20 CHAR) NOT NULL,
  source         VARCHAR2(20 CHAR) NOT NULL,
  client_name    VARCHAR2(128 CHAR),
  project_name   VARCHAR2(128 CHAR),
  document       JSON NOT NULL,
  CONSTRAINT agent_log_status_ck CHECK (status IN ('completed', 'error', 'blocked', 'unknown')),
  CONSTRAINT agent_log_source_ck CHECK (source IN ('http', 'a2a', 'mcp', 'node-red'))
);
CREATE INDEX agent_log_started_ix ON agent_log_traces (started_at DESC);
CREATE INDEX agent_log_agent_time_ix ON agent_log_traces (agent_id, started_at DESC);
CREATE INDEX agent_log_session_time_ix ON agent_log_traces (session_hash, started_at DESC);
CREATE INDEX agent_log_scope_time_ix ON agent_log_traces (client_name, project_name, started_at DESC);
