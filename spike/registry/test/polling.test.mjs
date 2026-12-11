import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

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

test('a polling client drains queued tasks and posts results', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  const registered = await register(base, 's1')

  const dispatched = await fetch(`${base}/v1/sessions/s1/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { kind: 'echo' } }),
  })
  assert.equal(dispatched.status, 202)
  const { taskId } = await dispatched.json()

  const next = await fetch(`${base}/v1/sessions/s1/tasks/next`, {
    headers: { authorization: `Bearer ${registered.sessionToken}` },
  })
  assert.equal(next.status, 200)
  const { task } = await next.json()
  assert.equal(task.taskId, taskId)

  const empty = await fetch(`${base}/v1/sessions/s1/tasks/next`, {
    headers: { authorization: `Bearer ${registered.sessionToken}` },
  })
  assert.equal(empty.status, 204)
  assert.equal(empty.headers.get('retry-after'), '5')

  const reported = await fetch(`${base}/v1/tasks/${taskId}/result`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${registered.sessionToken}`,
    },
    body: JSON.stringify({ ok: true }),
  })
  assert.equal(reported.status, 200)

  const result = await (await fetch(`${base}/v1/tasks/${taskId}`)).json()
  assert.equal(result.result.ok, true)
})

test('queued tasks flush to a stream when it connects', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  const registered = await register(base, 's2')

  const dispatched = await fetch(`${base}/v1/sessions/s2/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { kind: 'echo' } }),
  })
  const { taskId } = await dispatched.json()

  const socket = new WebSocket(`${base.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's2', token: registered.sessionToken }))
  const described = await (async () => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const found = messages.find(message => message.type === 'task.assign')
      if (found !== undefined) return found
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error('timed out waiting for task.assign')
  })()
  assert.equal(described.task.taskId, taskId)
})

test('task dispatch rejects payloads above the control-plane limit', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  await register(base, 's3')

  const tooLarge = await fetch(`${base}/v1/sessions/s3/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { data: 'x'.repeat(65 * 1024) } }),
  })
  assert.equal(tooLarge.status, 413)
  const payload = await tooLarge.json()
  assert.equal(payload.error.code, 'TASK_TOO_LARGE')

  const small = await fetch(`${base}/v1/sessions/s3/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })
  assert.equal(small.status, 202)
})

test('task results require the target session token', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  const registered = await register(base, 's4')
  const dispatched = await fetch(`${base}/v1/sessions/s4/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })
  const { taskId } = await dispatched.json()

  const missing = await fetch(`${base}/v1/tasks/${taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ok: true }),
  })
  assert.equal(missing.status, 401)

  const wrong = await fetch(`${base}/v1/tasks/${taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
    body: JSON.stringify({ ok: true }),
  })
  assert.equal(wrong.status, 401)

  const accepted = await fetch(`${base}/v1/tasks/${taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${registered.sessionToken}` },
    body: JSON.stringify({ ok: true }),
  })
  assert.equal(accepted.status, 200)
})
