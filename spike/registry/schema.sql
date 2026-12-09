CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  card JSONB NOT NULL,
  lease_seconds INTEGER NOT NULL,
  last_heartbeat BIGINT NOT NULL,
  registered_at BIGINT NOT NULL,
  epoch INTEGER NOT NULL,
  token TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_last_heartbeat_idx ON sessions (last_heartbeat);

CREATE TABLE IF NOT EXISTS tasks (
  task_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  kind TEXT,
  payload JSONB,
  status TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS tasks_session_idx ON tasks (session_id, status);

CREATE TABLE IF NOT EXISTS task_results (
  task_id TEXT PRIMARY KEY,
  ok BOOLEAN NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS presence_owners (
  session_id TEXT PRIMARY KEY,
  replica_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);
