import crypto from 'node:crypto'

export class RegistryStore {
  constructor({ now = () => Date.now(), leaseSeconds = 60, staleMultiplier = 3, db } = {}) {
    this.now = now
    this.leaseSeconds = leaseSeconds
    this.staleMultiplier = staleMultiplier
    this.db = db
    this.sessions = new Map()
    if (db !== undefined) {
      for (const row of db.prepare('SELECT * FROM sessions').all()) {
        this.sessions.set(row.session_id, {
          sessionId: row.session_id,
          namespace: row.namespace,
          card: JSON.parse(row.card),
          leaseSeconds: row.lease_seconds,
          lastHeartbeat: row.last_heartbeat,
          registeredAt: row.registered_at,
          epoch: row.epoch,
          token: row.token,
        })
      }
    }
  }

  persist(session) {
    if (this.db === undefined) return
    this.db.prepare(`
      INSERT INTO sessions (session_id, namespace, card, lease_seconds, last_heartbeat, registered_at, epoch, token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        namespace = excluded.namespace,
        card = excluded.card,
        lease_seconds = excluded.lease_seconds,
        last_heartbeat = excluded.last_heartbeat,
        epoch = excluded.epoch,
        token = excluded.token
    `).run(
      session.sessionId,
      session.namespace,
      JSON.stringify(session.card),
      session.leaseSeconds,
      session.lastHeartbeat,
      session.registeredAt,
      session.epoch,
      session.token,
    )
  }

  forget(sessionId) {
    if (this.db !== undefined) this.db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId)
  }

  staleAfterMs(session) {
    return session.leaseSeconds * 1000 * this.staleMultiplier
  }

  isStale(session, at = this.now()) {
    return at - session.lastHeartbeat > this.staleAfterMs(session)
  }

  get(sessionId) { return this.sessions.get(sessionId) }

  authenticate(sessionId, token) {
    const session = this.sessions.get(sessionId)
    if (session === undefined || token !== session.token) return undefined
    return session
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

  list({ skill, label, at = this.now() } = {}) {
    return [...this.sessions.values()]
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

  register({ sessionId, namespace, card, leaseSeconds, replace = false }) {
    const existing = this.sessions.get(sessionId)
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
    this.sessions.set(sessionId, session)
    this.persist(session)
    return { session: this.publicView(session), token: session.token, epoch: session.epoch }
  }

  updateCard(sessionId, token, card) {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return undefined
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    session.card = card
    this.persist(session)
    return this.publicView(session)
  }

  heartbeat(sessionId, token) {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return undefined
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    if (this.isStale(session)) {
      this.sessions.delete(sessionId)
      const error = new Error(`session ${sessionId} expired`)
      error.status = 410
      error.code = 'SESSION_EXPIRED'
      throw error
    }
    session.lastHeartbeat = this.now()
    this.persist(session)
    return { session: this.publicView(session), retryAfter: session.leaseSeconds }
  }

  remove(sessionId, token) {
    const session = this.sessions.get(sessionId)
    if (session === undefined) return false
    if (token !== session.token) {
      const error = new Error('invalid session token')
      error.status = 401
      error.code = 'INVALID_SESSION_TOKEN'
      throw error
    }
    this.sessions.delete(sessionId)
    this.forget(sessionId)
    return true
  }

  sweep(at = this.now()) {
    let removed = 0
    for (const [sessionId, session] of this.sessions) {
      if (this.isStale(session, at)) {
        this.sessions.delete(sessionId)
        this.forget(sessionId)
        removed += 1
      }
    }
    return removed
  }

  size() {
    return this.sessions.size
  }
}
