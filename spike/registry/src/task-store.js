/**
 * Shared task ownership and results.
 *
 * A task can be dispatched on one replica and its result can arrive on another;
 * both sides must resolve the same owner/result. Memory is for tests and the
 * single-process default, SQLite uses the registry database file, PostgreSQL is
 * the multi-host backend.
 */
export class MemoryTaskStore {
  constructor() {
    this.tasks = new Map()
    this.results = new Map()
  }

  async setTask(taskId, sessionId) { this.tasks.set(taskId, sessionId) }
  async getTaskOwner(taskId) { return this.tasks.get(taskId) }
  async setResult(taskId, result) { this.results.set(taskId, result) }
  async getResult(taskId) { return this.results.get(taskId) }
  async close() {}
}

export class SqliteTaskStore {
  constructor({ db, now = () => Date.now() }) {
    this.db = db
    this.now = now
    this.insertTask = db.prepare(`
      INSERT INTO tasks (task_id, session_id, kind, payload, status, created_at)
      VALUES (?, ?, NULL, NULL, 'dispatched', ?)
      ON CONFLICT (task_id) DO UPDATE SET session_id = excluded.session_id, status = 'dispatched'
    `)
    this.selectTask = db.prepare('SELECT session_id FROM tasks WHERE task_id = ?')
    this.upsertResult = db.prepare(`
      INSERT INTO task_results (task_id, ok, created_at) VALUES (?, ?, ?)
      ON CONFLICT (task_id) DO UPDATE SET ok = excluded.ok, created_at = excluded.created_at
    `)
    this.selectResult = db.prepare('SELECT ok, created_at FROM task_results WHERE task_id = ?')
  }

  async setTask(taskId, sessionId) { this.insertTask.run(taskId, sessionId, this.now()) }
  async getTaskOwner(taskId) { return this.selectTask.get(taskId)?.session_id }
  async setResult(taskId, result) { this.upsertResult.run(taskId, result.ok === true ? 1 : 0, result.at ?? this.now()) }
  async getResult(taskId) {
    const row = this.selectResult.get(taskId)
    return row === undefined ? undefined : { ok: row.ok === 1, at: Number(row.created_at) }
  }
  async close() {}
}

export class PostgresTaskStore {
  constructor({ pool, now = () => Date.now() }) {
    this.pool = pool
    this.now = now
  }

  async setTask(taskId, sessionId) {
    await this.pool.query(`
      INSERT INTO tasks (task_id, session_id, kind, payload, status, created_at)
      VALUES ($1, $2, NULL, NULL, 'dispatched', $3)
      ON CONFLICT (task_id) DO UPDATE SET session_id = EXCLUDED.session_id, status = 'dispatched'
    `, [taskId, sessionId, this.now()])
  }

  async getTaskOwner(taskId) {
    const result = await this.pool.query('SELECT session_id FROM tasks WHERE task_id = $1', [taskId])
    return result.rows[0]?.session_id
  }

  async setResult(taskId, result) {
    await this.pool.query(`
      INSERT INTO task_results (task_id, ok, created_at) VALUES ($1, $2, $3)
      ON CONFLICT (task_id) DO UPDATE SET ok = EXCLUDED.ok, created_at = EXCLUDED.created_at
    `, [taskId, result.ok === true, result.at ?? this.now()])
  }

  async getResult(taskId) {
    const result = await this.pool.query('SELECT ok, created_at FROM task_results WHERE task_id = $1', [taskId])
    const row = result.rows[0]
    return row === undefined ? undefined : { ok: row.ok === true, at: Number(row.created_at) }
  }

  async close() {}
}

export function createTaskStore({ taskStore, db, pool } = {}) {
  if (taskStore !== undefined) return taskStore
  if (pool !== undefined) return new PostgresTaskStore({ pool })
  if (db !== undefined) return new SqliteTaskStore({ db })
  return new MemoryTaskStore()
}
