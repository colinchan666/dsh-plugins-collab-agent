import crypto from 'node:crypto'

export class PostgresStore {
  constructor({ pool, now = () => Date.now(), leaseSeconds = 60, staleMultiplier = 3 }) {
    this.pool = pool
    this.now = now
    this.leaseSeconds = leaseSeconds
    this.staleMultiplier = staleMultiplier
  }

  static async connect({ connectionString, ...options }) {
    const { default: pg } = await import('pg')
    const pool = new pg.Pool({ connectionString })
    await pool.query('SELECT 1')
    return new PostgresStore({ pool, ...options })
  }

  rowToSession(row) {
    return {
      sessionId: row.session_id,
      namespace: row.namespace,
      card: row.card,
      leaseSeconds: row.lease_seconds,
      lastHeartbeat: Number(row.last_heartbeat),
      registeredAt: Number(row.registered_at),
      epoch: row.epoch,
      token: row.token,
    }
  }

  publicView(session) {
    return {
      sessionId: session.sessionId,
      namespace: session.namespace,
      card: session.card,
      leaseSeconds: session.leaseSeconds,
      epoch: session.epoch,
      lastHeartbeat: session.lastHeartbeat,
    }
  }

  isStale(session, at = this.now()) {
    return at - session.lastHeartbeat > session.leaseSeconds * 1000 * this.staleMultiplier
  }

  async get(sessionId) {
    const result = await this.pool.query('SELECT * FROM sessions WHERE session_id = $1', [sessionId])
    return result.rows[0] === undefined ? undefined : this.rowToSession(result.rows[0])
  }

  async authenticate(sessionId, token) {
    const session = await this.get(sessionId)
    if (session === undefined || token !== session.token) return undefined
    return session
  }

  async list({ skill, label } = {}) {
    const result = await this.pool.query('SELECT * FROM sessions')
    const at = this.now()
    return result.rows
      .map(row => this.rowToSession(row))
      .filter(session => !this.isStale(session, at))
      .filter(session => skill === undefined || (session.card.skills ?? []).some(item => item.id === skill))
      .filter(session => {
        if (label === undefined) return true
        const labels = session.card.extensions?.labels ?? {}
        const separator = label.indexOf('=')
        if (separator < 0) return label in labels
        return labels[label.slice(0, separator)] === label.slice(separator + 1)
      })
      .map(session => this.publicView(session))
  }

  async register({ sessionId, namespace, card, leaseSeconds, replace = false }) {
    const existing = await this.get(sessionId)
    if (existing !== undefined && !replace) {
      const error = new Error(`session ${sessionId} is already registered`)
      error.status = 409
      error.code = 'SESSION_CONFLICT'
      throw error
    }
    const at = this.now()
    const session = {
      sessionId,
      namespace,
      card,
      leaseSeconds: Number.isFinite(leaseSeconds) && leaseSeconds > 0 ? leaseSeconds : this.leaseSeconds,
      lastHeartbeat: at,
      registeredAt: existing?.registeredAt ?? at,
      epoch: (existing?.epoch ?? 0) + 1,
      token: crypto.randomBytes(24).toString('hex'),
    }
    await this.pool.query(`
      INSERT INTO sessions (session_id, namespace, card, lease_seconds, last_heartbeat, registered_at, epoch, token)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      ON CONFLICT (session_id) DO UPDATE SET
        namespace = EXCLUDED.namespace,
        card = EXCLUDED.card,
        lease_seconds = EXCLUDED.lease_seconds,
        last_heartbeat = EXCLUDED.last_heartbeat,
        epoch = EXCLUDED.epoch,
        token = EXCLUDED.token
    `, [session.sessionId, session.namespace, JSON.stringify(session.card), session.leaseSeconds, session.lastHeartbeat, session.registeredAt, session.epoch, session.token])
    return { session: this.publicView(session), token: session.token, epoch: session.epoch }
  }

  async updateCard(sessionId, token, card) {
    const session = await this.get(sessionId)
    if (session === undefined) return undefined
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    await this.pool.query('UPDATE sessions SET card = $2 WHERE session_id = $1', [sessionId, JSON.stringify(card)])
    return this.publicView({ ...session, card })
  }

  async heartbeat(sessionId, token) {
    const session = await this.get(sessionId)
    if (session === undefined) return undefined
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    if (this.isStale(session)) {
      await this.pool.query('DELETE FROM sessions WHERE session_id = $1', [sessionId])
      const error = new Error(`session ${sessionId} expired`)
      error.status = 410
      error.code = 'SESSION_EXPIRED'
      throw error
    }
    session.lastHeartbeat = this.now()
    await this.pool.query('UPDATE sessions SET last_heartbeat = $2 WHERE session_id = $1', [sessionId, session.lastHeartbeat])
    return { session: this.publicView(session), retryAfter: session.leaseSeconds }
  }

  async remove(sessionId, token) {
    const session = await this.get(sessionId)
    if (session === undefined) return false
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    await this.pool.query('DELETE FROM sessions WHERE session_id = $1', [sessionId])
    return true
  }

  async sweep(at = this.now()) {
    const result = await this.pool.query(
      'DELETE FROM sessions WHERE last_heartbeat < $1::bigint - lease_seconds::bigint * 1000 * $2::bigint',
      [at, this.staleMultiplier],
    )
    return result.rowCount
  }

  async close() {
    await this.pool.end()
  }
}
