/** Append-only control-plane audit events (dataset and session actions). */
export class MemoryAuditStore {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now
    this.events = []
    this.nextId = 1
  }

  async append(event) {
    const entry = { id: this.nextId++, ...event, createdAt: this.now() }
    this.events.push(entry)
    return entry
  }

  async list(limit = 50) {
    return this.events.slice(-limit).reverse()
  }
}

export class SqliteAuditStore {
  constructor({ db, now = () => Date.now() }) {
    this.db = db
    this.now = now
    this.insertStatement = db.prepare(`
      INSERT INTO audit_events (kind, session_id, dataset_name, detail, created_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    this.listStatement = db.prepare(`
      SELECT * FROM audit_events ORDER BY id DESC LIMIT ?
    `)
  }

  async append(event) {
    this.insertStatement.run(
      event.kind, event.sessionId ?? null, event.datasetName ?? null,
      event.detail === undefined ? null : JSON.stringify(event.detail), this.now(),
    )
  }

  async list(limit = 50) {
    return this.listStatement.all(limit).map(row => ({
      id: row.id,
      kind: row.kind,
      sessionId: row.session_id ?? undefined,
      datasetName: row.dataset_name ?? undefined,
      detail: row.detail === null ? undefined : JSON.parse(row.detail),
      createdAt: Number(row.created_at),
    }))
  }
}

export class PostgresAuditStore {
  constructor({ pool, now = () => Date.now() }) {
    this.pool = pool
    this.now = now
  }

  async append(event) {
    await this.pool.query(`
      INSERT INTO audit_events (kind, session_id, dataset_name, detail, created_at)
      VALUES ($1, $2, $3, $4, $5)
    `, [event.kind, event.sessionId ?? null, event.datasetName ?? null,
        event.detail === undefined ? null : JSON.stringify(event.detail), this.now()])
  }

  async list(limit = 50) {
    const result = await this.pool.query('SELECT * FROM audit_events ORDER BY id DESC LIMIT $1', [limit])
    return result.rows.map(row => ({
      id: Number(row.id),
      kind: row.kind,
      sessionId: row.session_id ?? undefined,
      datasetName: row.dataset_name ?? undefined,
      detail: row.detail === null ? undefined : row.detail,
      createdAt: Number(row.created_at),
    }))
  }
}

export function createAuditStore({ auditStore, db, pool } = {}) {
  if (auditStore !== undefined) return auditStore
  if (pool !== undefined) return new PostgresAuditStore({ pool })
  if (db !== undefined) return new SqliteAuditStore({ db })
  return new MemoryAuditStore()
}
