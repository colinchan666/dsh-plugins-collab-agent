import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { PostgresStore } from '../src/postgres-store.js'
import { RedisQueue } from '../src/queue.js'
import { createRegistryServer } from '../src/server.js'

const pgUrl = process.env.COLLAB_PG_URL
const redisUrl = process.env.COLLAB_REDIS_URL
const skip = pgUrl === undefined || redisUrl === undefined
  ? 'COLLAB_PG_URL and COLLAB_REDIS_URL are not set'
  : false

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

async function waitFor(predicate, timeout = 3_000) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > timeout) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('queued tasks are shared across replicas through Redis', { skip }, async t => {
  const store = await PostgresStore.connect({ connectionString: pgUrl })
  await store.pool.query('DELETE FROM sessions')
  const queue = await RedisQueue.connect({ url: redisUrl, prefix: `collab:test:${crypto.randomUUID()}` })
  const replicaA = createRegistryServer({ store, queue, namespaceTokens: { 'org-quant': 'dev-quant' } })
  const replicaB = createRegistryServer({ store, queue, namespaceTokens: { 'org-quant': 'dev-quant' } })
  await Promise.all([replicaA.ready, replicaB.ready])
  const baseA = await listen(replicaA.server)
  const baseB = await listen(replicaB.server)

  let socket
  t.after(async () => {
    try { socket?.close() } catch { /* closed */ }
    await new Promise(resolve => replicaA.server.close(resolve))
    await new Promise(resolve => replicaB.server.close(resolve))
    await queue.close()
    await store.pool.query('DELETE FROM sessions')
    await store.close()
  })

  const registration = await fetch(`${baseA}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      namespace: 'org-quant',
      proof: { type: 'token', value: 'dev-quant' },
      card,
    }),
  })
  const registered = await registration.json()

  const first = await fetch(`${baseA}/v1/sessions/s1/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { kind: 'echo' } }),
  })
  assert.equal(first.status, 202)
  assert.equal((await first.json()).queued, true)

  const next = await fetch(`${baseB}/v1/sessions/s1/tasks/next`, {
    headers: { authorization: `Bearer ${registered.sessionToken}` },
  })
  assert.equal(next.status, 200)
  assert.equal((await next.json()).task.kind, 'echo')

  const second = await fetch(`${baseA}/v1/sessions/s1/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { kind: 'flush' } }),
  })
  const { taskId } = await second.json()

  socket = new WebSocket(`${baseB.replace('http', 'ws')}/v1/stream`)
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's1', token: registered.sessionToken }))
  const delivered = await waitFor(() => messages.find(message => message.type === 'task.assign'))
  assert.equal(delivered.task.taskId, taskId)
})
