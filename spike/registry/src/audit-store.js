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

  async list({ limit = 50, offset = 0, kind, datasetName } = {}) {
    const filtered = this.events
      .filter(event => kind === undefined || event.kind === kind)
      .filter(event => datasetName === undefined || event.datasetName === datasetName)
      .slice()
      .reverse()
    return filtered.slice(offset, offset + limit)
  }

  async sweep(ttlMs, now = this.now()) {
    const cutoff = now - ttlMs
    this.events = this.events.filter(event => event.createdAt >= cutoff)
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
    this.listStatement = db.prepare('SELECT * FROM audit_events ORDER BY id DESC')
    this.sweepStatement = db.prepare('DELETE FROM audit_events WHERE created_at < ?')
  }

  async append(event) {
    this.insertStatement.run(
      event.kind, event.sessionId ?? null, event.datasetName ?? null,
      event.detail === undefined ? null : JSON.stringify(event.detail), this.now(),
    )
  }

  async list({ limit = 50, offset = 0, kind, datasetName } = {}) {
    const clauses = []
    const parameters = []
    if (kind !== undefined) { clauses.push('kind = ?'); parameters.push(kind) }
    if (datasetName !== undefined) { clauses.push('dataset_name = ?'); parameters.push(datasetName) }
    const where = clauses.length === 0 ? '' : `WHERE ${clauses.join(' AND ')}`
    const rows = this.db.prepare(`SELECT * FROM audit_events ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
      .all(...parameters, limit, offset)
    return rows.map(row => ({
      id: row.id,
      kind: row.kind,
      sessionId: row.session_id ?? undefined,
      datasetName: row.dataset_name ?? undefined,
      detail: row.detail === null ? undefined : JSON.parse(row.detail),
      createdAt: Number(row.created_at),
    }))
  }

  async sweep(ttlMs, now = this.now()) {
    this.sweepStatement.run(now - ttlMs)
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

  async list({ limit = 50, offset = 0, kind, datasetName } = {}) {
    const clauses = []
    const parameters = []
    if (kind !== undefined) { parameters.push(kind); clauses.push(`kind = $${parameters.length}`) }
    if (datasetName !== undefined) { parameters.push(datasetName); clauses.push(`dataset_name = $${parameters.length}`) }
    const where = clauses.length === 0 ? '' : `WHERE ${clauses.join(' AND ')}`
    parameters.push(limit, offset)
    const result = await this.pool.query(
      `SELECT * FROM audit_events ${where} ORDER BY id DESC LIMIT $${parameters.length - 1} OFFSET $${parameters.length}`,
      parameters,
    )
    return result.rows.map(row => ({
      id: Number(row.id),
      kind: row.kind,
      sessionId: row.session_id ?? undefined,
      datasetName: row.dataset_name ?? undefined,
      detail: row.detail === null ? undefined : row.detail,
      createdAt: Number(row.created_at),
    }))
  }

  async sweep(ttlMs, now = this.now()) {
    await this.pool.query('DELETE FROM audit_events WHERE created_at < $1', [now - ttlMs])
  }
}

export function createAuditStore({ auditStore, db, pool } = {}) {
  if (auditStore !== undefined) return auditStore
  if (pool !== undefined) return new PostgresAuditStore({ pool })
  if (db !== undefined) return new SqliteAuditStore({ db })
  return new MemoryAuditStore()
}
