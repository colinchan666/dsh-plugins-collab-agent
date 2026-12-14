import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { RedisBus } from '../src/redis-bus.js'
import { ReplicaPresence } from '../src/presence.js'

const url = process.env.COLLAB_REDIS_URL
const skip = url === undefined ? 'COLLAB_REDIS_URL is not set' : false

async function waitFor(predicate, timeout = 2_000) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > timeout) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('redis bus stores owners and publishes messages', { skip }, async t => {
  const suffix = crypto.randomUUID()
  const bus = await RedisBus.connect({ url, channel: `collab:test:${suffix}`, prefix: `collab:test:${suffix}` })
  t.after(() => bus.close())
  const received = []
  const unsubscribe = await bus.subscribe(message => received.push(message))

  await bus.setOwner('s1', 'replica-b', 30)
  assert.equal(await bus.getOwner('s1'), 'replica-b')
  await bus.publish({ targetReplicaId: 'replica-b', sessionId: 's1', task: { taskId: 't1' } })
  await waitFor(() => received.length === 1)
  assert.equal(received[0].task.taskId, 't1')

  await bus.clearOwner('s1')
  assert.equal(await bus.getOwner('s1'), undefined)
  unsubscribe()
})

test('two replicas route a task through redis', { skip }, async t => {
  const suffix = crypto.randomUUID()
  const channel = `collab:test:${suffix}`
  const prefix = `collab:test:${suffix}`
  const busA = await RedisBus.connect({ url, channel, prefix })
  const busB = await RedisBus.connect({ url, channel, prefix })
  t.after(() => Promise.all([busA.close(), busB.close()]))

  const replicaA = new ReplicaPresence({ bus: busA, replicaId: 'a' })
  const replicaB = new ReplicaPresence({ bus: busB, replicaId: 'b' })
  await replicaA.start()
  await replicaB.start()
  t.after(() => {
    replicaA.stop()
    replicaB.stop()
  })

  const received = []
  replicaB.attach('s1', { send: raw => received.push(JSON.parse(raw)) })
  const dispatched = await replicaA.dispatch('s1', { taskId: 't1', kind: 'echo' })
  assert.equal(dispatched, true)
  const delivered = await waitFor(() => received.find(message => message.type === 'task.assign'))
  assert.equal(delivered.task.taskId, 't1')
})
