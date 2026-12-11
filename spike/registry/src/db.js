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
      kind TEXT,
      payload TEXT,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS task_results (
      task_id TEXT PRIMARY KEY,
      ok INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  return db
}
