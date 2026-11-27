-- Execute como AGENT_MEMORY no Oracle AI Database 23ai/26ai.
CREATE TABLE agent_sessions (
  agent_id VARCHAR2(200 CHAR) NOT NULL,
  session_hash VARCHAR2(64 CHAR) NOT NULL,
  history JSON NOT NULL,
  revision NUMBER DEFAULT 1 NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL,
  CONSTRAINT agent_sessions_pk PRIMARY KEY (agent_id, session_hash)
);
CREATE INDEX agent_sessions_updated_ix ON agent_sessions (updated_at);
