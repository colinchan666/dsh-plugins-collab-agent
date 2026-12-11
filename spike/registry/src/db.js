import { DatabaseSync } from 'node:sqlite'

export function openDatabase(file = ':memory:') {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sessions (
      session_id TEXT PRIMARY KEY,
      namespace TEXT NOT NULL,
      card TEXT NOT NULL,
      lease_seconds INTEGER NOT NULL,
      last_heartbeat INTEGER NOT NULL,
      registered_at INTEGER NOT NULL,
      epoch INTEGER NOT NULL,
      token TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      task_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      requester_session_id TEXT,
      kind TEXT,
      payload TEXT,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_results (
      task_id TEXT PRIMARY KEY,
      ok INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      summary TEXT,
      artifacts TEXT,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      failure_kind TEXT
    );
    CREATE TABLE IF NOT EXISTS datasets (
      dataset_name TEXT PRIMARY KEY,
      namespace TEXT NOT NULL,
      owner_session_id TEXT NOT NULL,
      current_version TEXT NOT NULL,
      manifest_sha256 TEXT,
      visibility TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      deleted_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS dataset_acl (
      dataset_name TEXT NOT NULL,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (dataset_name, subject_type, subject_id, role)
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      session_id TEXT,
      dataset_name TEXT,
      detail TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_events_kind_idx ON audit_events (kind);
    CREATE INDEX IF NOT EXISTS audit_events_dataset_idx ON audit_events (dataset_name);
    CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at);
  `)
  try { db.exec('ALTER TABLE tasks ADD COLUMN requester_session_id TEXT') } catch { /* already present */ }
  try { db.exec('ALTER TABLE task_results ADD COLUMN acknowledged INTEGER NOT NULL DEFAULT 0') } catch { /* already present */ }
  try { db.exec('ALTER TABLE task_results ADD COLUMN failure_kind TEXT') } catch { /* already present */ }
  for (const [name, type] of [['summary', 'TEXT'], ['artifacts', 'TEXT']]) {
    try { db.exec(`ALTER TABLE task_results ADD COLUMN ${name} ${type}`) } catch { /* already present */ }
  }
  return db
}
