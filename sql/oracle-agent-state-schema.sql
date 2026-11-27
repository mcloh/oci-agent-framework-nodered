-- Execute como AGENT_MEMORY; os históricos existentes permanecem inalterados.
CREATE TABLE agent_shared_states (
  owner_id VARCHAR2(200 CHAR) NOT NULL,
  session_hash VARCHAR2(64 CHAR) NOT NULL,
  state_doc JSON NOT NULL,
  revision NUMBER DEFAULT 1 NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL,
  CONSTRAINT agent_shared_states_pk PRIMARY KEY (owner_id, session_hash)
);
