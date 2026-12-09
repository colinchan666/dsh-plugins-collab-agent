export class RedisBus {
  constructor({ pub, sub, channel = 'collab:tasks', prefix = 'collab' }) {
    this.pub = pub
    this.sub = sub
    this.channel = channel
    this.prefix = prefix
  }

  static async connect({ url, channel, prefix } = {}) {
    const { createClient } = await import('redis')
    const pub = createClient({ url })
    const sub = pub.duplicate()
    await pub.connect()
    await sub.connect()
    return new RedisBus({ pub, sub, channel, prefix })
  }

  async setOwner(sessionId, replicaId, ttlSeconds = 60) {
    await this.pub.set(`${this.prefix}:owner:${sessionId}`, replicaId, { EX: ttlSeconds })
  }

  async getOwner(sessionId) {
    return (await this.pub.get(`${this.prefix}:owner:${sessionId}`)) ?? undefined
  }

  async clearOwner(sessionId) {
    await this.pub.del(`${this.prefix}:owner:${sessionId}`)
  }

  async publish(message) {
    await this.pub.publish(this.channel, JSON.stringify(message))
  }

  async subscribe(handler) {
    const listener = raw => handler(JSON.parse(raw))
    await this.sub.subscribe(this.channel, listener)
    return () => { void this.sub.unsubscribe(this.channel, listener) }
  }

  async close() {
    await this.pub.quit()
    await this.sub.quit()
  }
}
