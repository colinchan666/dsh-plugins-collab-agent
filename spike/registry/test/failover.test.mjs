import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { ReplicaPresence } from '../src/presence.js'
import { RedisBus } from '../src/redis-bus.js'

const url = process.env.COLLAB_REDIS_URL
const skip = url === undefined ? 'COLLAB_REDIS_URL is not set' : false

async function waitFor(predicate, timeout = 3_000) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > timeout) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('owner TTL lets a new replica take over after a crash', { skip }, async t => {
  const suffix = crypto.randomUUID()
  const channel = `collab:test:${suffix}`
  const prefix = `collab:test:${suffix}`
  const busA = await RedisBus.connect({ url, channel, prefix })
  const busB = await RedisBus.connect({ url, channel, prefix })
  const busC = await RedisBus.connect({ url, channel, prefix })
  t.after(() => Promise.all([busA.close(), busB.close(), busC.close()]))

  const replicaA = new ReplicaPresence({ bus: busA, replicaId: 'a', ownerTtlSeconds: 1 })
  const replicaB = new ReplicaPresence({ bus: busB, replicaId: 'b', ownerTtlSeconds: 1 })
  const replicaC = new ReplicaPresence({ bus: busC, replicaId: 'c', ownerTtlSeconds: 1 })
  await Promise.all([replicaA.start(), replicaB.start(), replicaC.start()])
  t.after(() => {
    replicaA.stop()
    replicaB.stop()
    replicaC.stop()
  })

  const receivedByB = []
  await replicaB.attach('s1', { send: raw => receivedByB.push(JSON.parse(raw)) })

  // Simulate a crash: stop the subscriber and drop local streams without
  // clearing the owner key. The key expires after ownerTtlSeconds.
  replicaB.stop()
  replicaB.local.clear()
  await new Promise(resolve => setTimeout(resolve, 1_200))

  const receivedByC = []
  await replicaC.attach('s1', { send: raw => receivedByC.push(JSON.parse(raw)) })

  const dispatched = await replicaA.dispatch('s1', { taskId: 't1', kind: 'echo' })
  assert.equal(dispatched, true)
  const delivered = await waitFor(() => receivedByC.find(message => message.type === 'task.assign'))
  assert.equal(delivered.task.taskId, 't1')
  assert.equal(receivedByB.length, 0)
})
