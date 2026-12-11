/**
 * Shared task ownership and results.
 *
 * A task can be dispatched on one replica and its result can arrive on another;
 * both sides must resolve the same owner/result. Memory is for tests and the
 * single-process default, SQLite uses the registry database file, PostgreSQL is
 * the multi-host backend.
 */
export class MemoryTaskStore {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now
    this.tasks = new Map()
    this.results = new Map()
  }

  async setTask(taskId, sessionId, requesterSessionId) {
    this.tasks.set(taskId, { sessionId, requesterSessionId, createdAt: this.now(), status: 'dispatched' })
  }
  async getTaskOwner(taskId) { return this.tasks.get(taskId)?.sessionId }
  async getRequester(taskId) { return this.tasks.get(taskId)?.requesterSessionId }
  async getTaskCreatedAt(taskId) { return this.tasks.get(taskId)?.createdAt }
  async setResult(taskId, result) {
    this.results.set(taskId, { ...result, acknowledged: false })
    const task = this.tasks.get(taskId)
    if (task !== undefined) task.status = 'completed'
  }
  async getResult(taskId) {
    const result = this.results.get(taskId)
    return result === undefined ? undefined : {
      ok: result.ok,
      at: result.at,
      summary: result.summary,
      artifacts: result.artifacts,
    }
  }
  async ackResult(taskId) {
    const result = this.results.get(taskId)
    if (result !== undefined) result.acknowledged = true
  }
  async pendingResults(requesterSessionId) {
    const pending = []
    for (const [taskId, result] of this.results) {
      const task = this.tasks.get(taskId)
      if (task?.requesterSessionId === requesterSessionId && result.acknowledged !== true) {
        pending.push({ taskId, result })
      }
    }
    return pending
  }

  async pendingNotifications() {
    const pending = []
    for (const [taskId, result] of this.results) {
      const task = this.tasks.get(taskId)
      if (task?.requesterSessionId !== undefined && result.acknowledged !== true) {
        pending.push({ taskId, requesterSessionId: task.requesterSessionId, result })
      }
    }
    return pending
  }
  async setStatus(taskId, status) {
    const task = this.tasks.get(taskId)
    if (task !== undefined) task.status = status
  }
  async activeCounts() {
    const counts = {}
    for (const task of this.tasks.values()) {
      if (task.status !== 'dispatched') continue
      counts[task.sessionId] = (counts[task.sessionId] ?? 0) + 1
    }
    return counts
  }

  async list(limit = 50) {
    return [...this.tasks.entries()]
      .map(([taskId, task]) => ({ taskId, sessionId: task.sessionId, status: task.status, createdAt: task.createdAt }))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
  }
  async sweep(ttlMs, now = this.now()) {
    const cutoff = now - ttlMs
    for (const [taskId, task] of this.tasks) {
      if (task.createdAt < cutoff) this.tasks.delete(taskId)
    }
    for (const [taskId, result] of this.results) {
      if ((result.at ?? 0) < cutoff) this.results.delete(taskId)
    }
  }
  async close() {}
}

export class SqliteTaskStore {
  constructor({ db, now = () => Date.now() }) {
    this.db = db
    this.now = now
    this.insertTask = db.prepare(`
      INSERT INTO tasks (task_id, session_id, requester_session_id, kind, payload, status, created_at)
      VALUES (?, ?, ?, NULL, NULL, 'dispatched', ?)
      ON CONFLICT (task_id) DO UPDATE SET
        session_id = excluded.session_id,
        requester_session_id = excluded.requester_session_id,
        status = 'dispatched'
    `)
    this.selectTask = db.prepare('SELECT session_id, requester_session_id FROM tasks WHERE task_id = ?')
    this.upsertResult = db.prepare(`
      INSERT INTO task_results (task_id, ok, created_at, summary, artifacts, acknowledged, failure_kind)
      VALUES (?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT (task_id) DO UPDATE SET
        ok = excluded.ok, created_at = excluded.created_at,
        summary = excluded.summary, artifacts = excluded.artifacts,
        acknowledged = 0, failure_kind = excluded.failure_kind
    `)
    this.selectResult = db.prepare('SELECT ok, created_at, summary, artifacts, failure_kind FROM task_results WHERE task_id = ?')
    this.ackResultStatement = db.prepare('UPDATE task_results SET acknowledged = 1 WHERE task_id = ?')
    this.pendingResultsStatement = db.prepare(`
      SELECT r.task_id, r.ok, r.created_at, r.summary, r.artifacts, r.failure_kind
      FROM task_results r JOIN tasks t ON t.task_id = r.task_id
      WHERE t.requester_session_id = ? AND r.acknowledged = 0
    `)
    this.pendingNotificationsStatement = db.prepare(`
      SELECT r.task_id, r.ok, r.created_at, r.summary, r.artifacts, r.failure_kind, t.requester_session_id
      FROM task_results r JOIN tasks t ON t.task_id = r.task_id
      WHERE r.acknowledged = 0 AND t.requester_session_id IS NOT NULL
    `)
    this.listTasks = db.prepare('SELECT task_id, session_id, status, created_at FROM tasks ORDER BY created_at DESC LIMIT ?')
    this.activeTasks = db.prepare("SELECT session_id, COUNT(*) AS count FROM tasks WHERE status = 'dispatched' GROUP BY session_id")
    this.markCompleted = db.prepare("UPDATE tasks SET status = 'completed' WHERE task_id = ?")
    this.updateStatus = db.prepare('UPDATE tasks SET status = ? WHERE task_id = ?')
    this.deleteOldTasks = db.prepare('DELETE FROM tasks WHERE created_at < ?')
    this.deleteOldResults = db.prepare('DELETE FROM task_results WHERE created_at < ?')
  }

  async setTask(taskId, sessionId, requesterSessionId) {
    this.insertTask.run(taskId, sessionId, requesterSessionId ?? null, this.now())
  }
  async getTaskOwner(taskId) { return this.selectTask.get(taskId)?.session_id }
  async getRequester(taskId) { return this.selectTask.get(taskId)?.requester_session_id ?? undefined }
  async getTaskCreatedAt(taskId) { return Number(this.selectTask.get(taskId)?.created_at ?? 0) || undefined }
  async setResult(taskId, result) {
    this.upsertResult.run(
      taskId, result.ok === true ? 1 : 0, result.at ?? this.now(),
      result.summary ?? null,
      result.artifacts === undefined ? null : JSON.stringify(result.artifacts),
      result.failureKind ?? null,
    )
    this.markCompleted.run(taskId)
  }
  async setStatus(taskId, status) { this.updateStatus.run(status, taskId) }
  async ackResult(taskId) { this.ackResultStatement.run(taskId) }
  async pendingResults(requesterSessionId) {
    return this.pendingResultsStatement.all(requesterSessionId).map(row => ({
      taskId: row.task_id,
      result: {
        ok: row.ok === 1,
        at: Number(row.created_at),
        summary: row.summary ?? undefined,
        artifacts: row.artifacts === null ? undefined : JSON.parse(row.artifacts),
        ...(row.failure_kind === null ? {} : { failureKind: row.failure_kind }),
      },
    }))
  }

  async pendingNotifications() {
    return this.pendingNotificationsStatement.all().map(row => ({
      taskId: row.task_id,
      requesterSessionId: row.requester_session_id,
      result: {
        ok: row.ok === 1,
        at: Number(row.created_at),
        summary: row.summary ?? undefined,
        artifacts: row.artifacts === null ? undefined : JSON.parse(row.artifacts),
      },
    }))
  }
  async getResult(taskId) {
    const row = this.selectResult.get(taskId)
    return row === undefined ? undefined : {
      ok: row.ok === 1,
      at: Number(row.created_at),
      summary: row.summary ?? undefined,
      artifacts: row.artifacts === null ? undefined : JSON.parse(row.artifacts),
      ...(row.failure_kind === null ? {} : { failureKind: row.failure_kind }),
    }
  }
  async activeCounts() {
    return Object.fromEntries(this.activeTasks.all().map(row => [row.session_id, Number(row.count)]))
  }

  async list(limit = 50) {
    return this.listTasks.all(limit).map(row => ({
      taskId: row.task_id,
      sessionId: row.session_id,
      status: row.status,
      createdAt: Number(row.created_at),
    }))
  }
  async sweep(ttlMs, now = this.now()) {
    const cutoff = now - ttlMs
    this.deleteOldTasks.run(cutoff)
    this.deleteOldResults.run(cutoff)
  }
  async close() {}
}

export class PostgresTaskStore {
  constructor({ pool, now = () => Date.now() }) {
    this.pool = pool
    this.now = now
  }

  async setTask(taskId, sessionId, requesterSessionId) {
    await this.pool.query(`
      INSERT INTO tasks (task_id, session_id, requester_session_id, kind, payload, status, created_at)
      VALUES ($1, $2, $3, NULL, NULL, 'dispatched', $4)
      ON CONFLICT (task_id) DO UPDATE SET
        session_id = EXCLUDED.session_id,
        requester_session_id = EXCLUDED.requester_session_id,
        status = 'dispatched'
    `, [taskId, sessionId, requesterSessionId ?? null, this.now()])
  }

  async getTaskOwner(taskId) {
    const result = await this.pool.query('SELECT session_id FROM tasks WHERE task_id = $1', [taskId])
    return result.rows[0]?.session_id
  }

  async getRequester(taskId) {
    const result = await this.pool.query('SELECT requester_session_id FROM tasks WHERE task_id = $1', [taskId])
    return result.rows[0]?.requester_session_id ?? undefined
  }

  async getTaskCreatedAt(taskId) {
    const result = await this.pool.query('SELECT created_at FROM tasks WHERE task_id = $1', [taskId])
    return result.rows[0]?.created_at === undefined ? undefined : Number(result.rows[0].created_at)
  }

  async setResult(taskId, result) {
    await this.pool.query(`
      INSERT INTO task_results (task_id, ok, created_at, summary, artifacts, acknowledged, failure_kind)
      VALUES ($1, $2, $3, $4, $5, FALSE, $6)
      ON CONFLICT (task_id) DO UPDATE SET
        ok = EXCLUDED.ok, created_at = EXCLUDED.created_at,
        summary = EXCLUDED.summary, artifacts = EXCLUDED.artifacts,
        acknowledged = FALSE, failure_kind = EXCLUDED.failure_kind
    `, [taskId, result.ok === true, result.at ?? this.now(), result.summary ?? null,
        result.artifacts === undefined ? null : JSON.stringify(result.artifacts), result.failureKind ?? null])
    await this.pool.query("UPDATE tasks SET status = 'completed' WHERE task_id = $1", [taskId])
  }

  async setStatus(taskId, status) {
    await this.pool.query('UPDATE tasks SET status = $2 WHERE task_id = $1', [taskId, status])
  }

  async ackResult(taskId) {
    await this.pool.query('UPDATE task_results SET acknowledged = TRUE WHERE task_id = $1', [taskId])
  }

  async pendingResults(requesterSessionId) {
    const result = await this.pool.query(`
      SELECT r.task_id, r.ok, r.created_at, r.summary, r.artifacts
      FROM task_results r JOIN tasks t ON t.task_id = r.task_id
      WHERE t.requester_session_id = $1 AND r.acknowledged = FALSE
    `, [requesterSessionId])
    return result.rows.map(row => ({
      taskId: row.task_id,
      result: {
        ok: row.ok === true,
        at: Number(row.created_at),
        summary: row.summary ?? undefined,
        artifacts: row.artifacts ?? undefined,
        ...(row.failure_kind === null ? {} : { failureKind: row.failure_kind }),
      },
    }))
  }

  async pendingNotifications() {
    const result = await this.pool.query(`
      SELECT r.task_id, r.ok, r.created_at, r.summary, r.artifacts, t.requester_session_id
      FROM task_results r JOIN tasks t ON t.task_id = r.task_id
      WHERE r.acknowledged = FALSE AND t.requester_session_id IS NOT NULL
    `)
    return result.rows.map(row => ({
      taskId: row.task_id,
      requesterSessionId: row.requester_session_id,
      result: {
        ok: row.ok === true,
        at: Number(row.created_at),
        summary: row.summary ?? undefined,
        artifacts: row.artifacts ?? undefined,
      },
    }))
  }

  async getResult(taskId) {
    const result = await this.pool.query('SELECT ok, created_at, summary, artifacts FROM task_results WHERE task_id = $1', [taskId])
    const row = result.rows[0]
    return row === undefined ? undefined : {
      ok: row.ok === true,
      at: Number(row.created_at),
      summary: row.summary ?? undefined,
      artifacts: row.artifacts === null ? undefined : row.artifacts,
      ...(row.failure_kind === null ? {} : { failureKind: row.failure_kind }),
    }
  }
  async activeCounts() {
    const result = await this.pool.query("SELECT session_id, COUNT(*) AS count FROM tasks WHERE status = 'dispatched' GROUP BY session_id")
    return Object.fromEntries(result.rows.map(row => [row.session_id, Number(row.count)]))
  }

  async list(limit = 50) {
    const result = await this.pool.query('SELECT task_id, session_id, status, created_at FROM tasks ORDER BY created_at DESC LIMIT $1', [limit])
    return result.rows.map(row => ({
      taskId: row.task_id,
      sessionId: row.session_id,
      status: row.status,
      createdAt: Number(row.created_at),
    }))
  }

  async sweep(ttlMs, now = this.now()) {
    const cutoff = now - ttlMs
    await this.pool.query('DELETE FROM tasks WHERE created_at < $1', [cutoff])
    await this.pool.query('DELETE FROM task_results WHERE created_at < $1', [cutoff])
  }

  async close() {}
}

export function createTaskStore({ taskStore, db, pool } = {}) {
  if (taskStore !== undefined) return taskStore
  if (pool !== undefined) return new PostgresTaskStore({ pool })
  if (db !== undefined) return new SqliteTaskStore({ db })
  return new MemoryTaskStore()
}
