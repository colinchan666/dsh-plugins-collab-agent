export class MemoryQueue {
  constructor() {
    this.items = new Map()
  }

  async enqueue(sessionId, task) {
    const list = this.items.get(sessionId) ?? []
    list.push(task)
    this.items.set(sessionId, list)
  }

  async dequeue(sessionId) {
    const list = this.items.get(sessionId)
    if (list === undefined || list.length === 0) return undefined
    const task = list.shift()
    if (list.length === 0) this.items.delete(sessionId)
    return task
  }

  async size(sessionId) {
    return this.items.get(sessionId)?.length ?? 0
  }

  async drain(sessionId) {
    const list = this.items.get(sessionId) ?? []
    this.items.delete(sessionId)
    return list
  }
}

export class RedisQueue {
  constructor({ client, prefix = 'collab' }) {
    this.client = client
    this.prefix = prefix
  }

  static async connect({ url, prefix = 'collab' } = {}) {
    const { createClient } = await import('redis')
    const client = createClient({ url })
    await client.connect()
    return new RedisQueue({ client, prefix })
  }

  key(sessionId) {
    return `${this.prefix}:queue:${sessionId}`
  }

  async enqueue(sessionId, task) {
    await this.client.rPush(this.key(sessionId), JSON.stringify(task))
  }

  async dequeue(sessionId) {
    const raw = await this.client.lPop(this.key(sessionId))
    return raw === null ? undefined : JSON.parse(raw)
  }

  async size(sessionId) {
    return this.client.lLen(this.key(sessionId))
  }

  async drain(sessionId) {
    const items = await this.client.lRange(this.key(sessionId), 0, -1)
    if (items.length > 0) await this.client.del(this.key(sessionId))
    return items.map(item => JSON.parse(item))
  }

  async close() {
    await this.client.quit()
  }
}
