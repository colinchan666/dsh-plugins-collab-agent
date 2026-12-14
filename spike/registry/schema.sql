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
  requester_session_id TEXT,
  kind TEXT,
  payload JSONB,
  status TEXT NOT NULL,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS tasks_session_idx ON tasks (session_id, status);
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS requester_session_id TEXT;

CREATE TABLE IF NOT EXISTS task_results (
  task_id TEXT PRIMARY KEY,
  ok BOOLEAN NOT NULL,
  created_at BIGINT NOT NULL,
  summary TEXT,
  artifacts JSONB,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  failure_kind TEXT
);

ALTER TABLE task_results ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE task_results ADD COLUMN IF NOT EXISTS artifacts JSONB;
ALTER TABLE task_results ADD COLUMN IF NOT EXISTS acknowledged BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE task_results ADD COLUMN IF NOT EXISTS failure_kind TEXT;

CREATE TABLE IF NOT EXISTS presence_owners (
  session_id TEXT PRIMARY KEY,
  replica_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);


CREATE TABLE IF NOT EXISTS datasets (
  dataset_name TEXT PRIMARY KEY,
  namespace TEXT NOT NULL,
  owner_session_id TEXT NOT NULL,
  current_version TEXT NOT NULL,
  manifest_sha256 TEXT,
  visibility TEXT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);

CREATE INDEX IF NOT EXISTS datasets_namespace_idx ON datasets (namespace);

CREATE TABLE IF NOT EXISTS dataset_acl (
  dataset_name TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (dataset_name, subject_type, subject_id, role)
);


CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  session_id TEXT,
  dataset_name TEXT,
  detail JSONB,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at);
CREATE INDEX IF NOT EXISTS audit_events_kind_idx ON audit_events (kind);
CREATE INDEX IF NOT EXISTS audit_events_dataset_idx ON audit_events (dataset_name);
