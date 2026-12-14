import crypto from 'node:crypto'

/** In-process bus used by tests and single-process deployments. */
export class LocalBus {
  constructor() {
    this.owners = new Map()
    this.subscribers = new Set()
  }

  async setOwner(sessionId, replicaId) { this.owners.set(sessionId, replicaId) }
  async getOwner(sessionId) { return this.owners.get(sessionId) }
  async clearOwner(sessionId) { this.owners.delete(sessionId) }

  async publish(message) {
    for (const subscriber of this.subscribers) await subscriber(message)
  }

  subscribe(handler) {
    this.subscribers.add(handler)
    return () => this.subscribers.delete(handler)
  }
}

/**
 * Per-replica presence. Streams live in `local`; cross-replica task routing
 * goes through the bus using the owner map.
 *
 * Production replaces LocalBus with a Redis-backed bus (owner keys + pub/sub).
 */
export class ReplicaPresence {
  constructor({ bus = new LocalBus(), replicaId = crypto.randomUUID(), ownerTtlSeconds = 60 } = {}) {
    this.bus = bus
    this.replicaId = replicaId
    this.ownerTtlSeconds = ownerTtlSeconds
    this.local = new Map()
    this.unsubscribe = undefined
  }

  async start() {
    this.unsubscribe = await this.bus.subscribe(async message => {
      if (message.targetReplicaId !== this.replicaId) return
      const connection = this.local.get(message.sessionId)
      if (connection !== undefined) {
        if (message.kind === 'cancel') {
          connection.send(JSON.stringify({ type: 'task.cancel', taskId: message.taskId }))
        } else if (message.kind === 'notify') {
          connection.send(JSON.stringify(message.message))
        } else {
          connection.send(JSON.stringify({ type: 'task.assign', task: message.task }))
        }
      }
    })
  }

  async attach(sessionId, connection) {
    this.local.set(sessionId, connection)
    await this.bus.setOwner(sessionId, this.replicaId, this.ownerTtlSeconds)
  }

  detach(sessionId, connection) {
    if (this.local.get(sessionId) !== connection) return
    this.local.delete(sessionId)
    void this.bus.clearOwner(sessionId)
  }

  async dispatch(sessionId, task) {
    const connection = this.local.get(sessionId)
    if (connection !== undefined) {
      connection.send(JSON.stringify({ type: 'task.assign', task }))
      return true
    }
    const owner = await this.bus.getOwner(sessionId)
    if (owner === undefined || owner === this.replicaId) return false
    await this.bus.publish({ targetReplicaId: owner, sessionId, task })
    return true
  }

  async notify(sessionId, message) {
    const connection = this.local.get(sessionId)
    if (connection !== undefined) {
      connection.send(JSON.stringify(message))
      return true
    }
    const owner = await this.bus.getOwner(sessionId)
    if (owner === undefined || owner === this.replicaId) return false
    await this.bus.publish({ kind: 'notify', targetReplicaId: owner, sessionId, message })
    return true
  }

  async cancel(sessionId, taskId) {
    const connection = this.local.get(sessionId)
    if (connection !== undefined) {
      connection.send(JSON.stringify({ type: 'task.cancel', taskId }))
      return true
    }
    const owner = await this.bus.getOwner(sessionId)
    if (owner === undefined || owner === this.replicaId) return false
    await this.bus.publish({ targetReplicaId: owner, sessionId, taskId, kind: 'cancel' })
    return true
  }

  stop() {
    if (this.unsubscribe !== undefined) this.unsubscribe()
    this.unsubscribe = undefined
  }
}
