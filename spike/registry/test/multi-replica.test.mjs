import assert from 'node:assert/strict'
import test from 'node:test'

import { LocalBus } from '../src/presence.js'
import { createRegistryServer } from '../src/server.js'
import { RegistryStore } from '../src/store.js'

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

async function register(base, sessionId) {
  const response = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      namespace: 'org-quant',
      proof: { type: 'token', value: 'dev-quant' },
      card,
    }),
  })
  assert.equal(response.status, 201)
  return response.json()
}

async function waitFor(predicate, timeout = 2_000) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > timeout) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('a task dispatched on one replica reaches a stream on another', async t => {
  const bus = new LocalBus()
  const store = new RegistryStore({ leaseSeconds: 60 })
  const replicaA = createRegistryServer({ store, bus, namespaceTokens: { 'org-quant': 'dev-quant' } })
  const replicaB = createRegistryServer({ store, bus, namespaceTokens: { 'org-quant': 'dev-quant' } })
  const baseA = await listen(replicaA.server)
  const baseB = await listen(replicaB.server)
  t.after(() => {
    replicaA.server.close()
    replicaB.server.close()
  })

  const registered = await register(baseA, 's1')

  const socket = new WebSocket(`${baseB.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's1', token: registered.sessionToken }))
  await waitFor(() => messages.some(message => message.type === 'welcome'))

  const dispatched = await fetch(`${baseA}/v1/sessions/s1/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { kind: 'echo' } }),
  })
  assert.equal(dispatched.status, 202)
  const { taskId, queued } = await dispatched.json()
  assert.equal(queued, false)

  const assigned = await waitFor(() => messages.find(message => message.type === 'task.assign'))
  assert.equal(assigned.task.taskId, taskId)

  socket.send(JSON.stringify({ type: 'task.result', taskId, ok: true }))
  const result = await waitFor(async () => {
    const response = await fetch(`${baseB}/v1/tasks/${taskId}`)
    if (response.status !== 200) return undefined
    return (await response.json()).result
  })
  assert.equal(result.ok, true)
})
