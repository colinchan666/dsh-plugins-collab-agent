import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

const card = { name: 'worker', skills: [{ id: 'data.produce' }], extensions: { capacity: 2 } }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('session discovery exposes active task counts', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const registered = await (await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 's-load', namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })).json()

  const dispatched = await (await fetch(`${base}/v1/sessions/s-load/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()

  const busy = await (await fetch(`${base}/v1/sessions`)).json()
  assert.equal(busy.sessions.find(session => session.sessionId === 's-load').activeTasks, 1)

  const reported = await fetch(`${base}/v1/tasks/${dispatched.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${registered.sessionToken}` },
    body: JSON.stringify({ ok: true, summary: 'done', artifacts: ['out/a.txt'] }),
  })
  assert.equal(reported.status, 200)
  const taskResult = await (await fetch(`${base}/v1/tasks/${dispatched.taskId}`)).json()
  assert.equal(taskResult.result.summary, 'done')
  assert.deepEqual(taskResult.result.artifacts, ['out/a.txt'])

  const idle = await (await fetch(`${base}/v1/sessions`)).json()
  assert.equal(idle.sessions.find(session => session.sessionId === 's-load').activeTasks, 0)
})

test('cancelling a task marks it cancelled and clears active counts', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: 's-cancel', namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })
  const dispatched = await (await fetch(`${base}/v1/sessions/s-cancel/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()

  const cancelled = await fetch(`${base}/v1/tasks/${dispatched.taskId}/cancel`, { method: 'POST' })
  assert.equal(cancelled.status, 200)

  const sessions = await (await fetch(`${base}/v1/sessions`)).json()
  assert.equal(sessions.sessions.find(session => session.sessionId === 's-cancel').activeTasks, 0)
  const overview = await (await fetch(`${base}/v1/admin/overview`)).json()
  assert.equal(overview.tasks.find(task => task.taskId === dispatched.taskId).status, 'cancelled')
})

test('the requester receives a task.result over its stream', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  const register = async sessionId => (await (await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })).json())
  const requester = await register('s-requester')
  const worker = await register('s-worker')

  const socket = new WebSocket(`${base.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's-requester', token: requester.sessionToken }))
  const deadline = Date.now() + 2_000
  while (!messages.some(message => message.type === 'welcome') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }

  const dispatched = await (await fetch(`${base}/v1/sessions/s-worker/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-requester',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()

  await fetch(`${base}/v1/tasks/${dispatched.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: true, summary: 'done' }),
  })

  const resultDeadline = Date.now() + 2_000
  while (!messages.some(message => message.type === 'task.result') && Date.now() < resultDeadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const result = messages.find(message => message.type === 'task.result')
  assert.ok(result)
  assert.equal(result.taskId, dispatched.taskId)
  assert.equal(result.result.ok, true)
  assert.equal(result.result.summary, 'done')
})


test('pending results replay when the requester reconnects', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())
  const register = async sessionId => (await (await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })).json())
  const requester = await register('s-requester-pending')
  const worker = await register('s-worker-pending')

  const denied = await fetch(`${base}/v1/sessions/s-worker-pending/tasks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-collab-session-id': 's-requester-pending' },
    body: JSON.stringify({ task: { instruction: 'spoof' } }),
  })
  assert.equal(denied.status, 401)

  const dispatched = await (await fetch(`${base}/v1/sessions/s-worker-pending/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-requester-pending',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()
  await fetch(`${base}/v1/tasks/${dispatched.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: true, summary: 'pending' }),
  })

  const socket = new WebSocket(`${base.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's-requester-pending', token: requester.sessionToken }))
  const deadline = Date.now() + 2_000
  while (!messages.some(message => message.type === 'task.result') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const result = messages.find(message => message.type === 'task.result')
  assert.ok(result)
  assert.equal(result.taskId, dispatched.taskId)
  assert.equal(result.result.summary, 'pending')
  socket.send(JSON.stringify({ type: 'task.result.ack', taskId: dispatched.taskId }))
})

test('unacknowledged results are retried until acknowledged', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' }, resultRetryMs: 50 })
  const base = await listen(server)
  t.after(() => server.close())
  const register = async sessionId => (await (await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })).json())
  const requester = await register('s-requester-retry')
  const worker = await register('s-worker-retry')

  const socket = new WebSocket(`${base.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's-requester-retry', token: requester.sessionToken }))
  await new Promise(resolve => setTimeout(resolve, 30))

  const dispatched = await (await fetch(`${base}/v1/sessions/s-worker-retry/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-requester-retry',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()
  await fetch(`${base}/v1/tasks/${dispatched.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: true, summary: 'retry-me' }),
  })

  const firstDeadline = Date.now() + 1_000
  while (!messages.some(message => message.type === 'task.result') && Date.now() < firstDeadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const first = messages.find(message => message.type === 'task.result')
  assert.ok(first)
  await new Promise(resolve => setTimeout(resolve, 120))
  const before = messages.filter(message => message.type === 'task.result').length
  assert.ok(before >= 2)
  socket.send(JSON.stringify({ type: 'task.result.ack', taskId: first.taskId }))
  await new Promise(resolve => setTimeout(resolve, 150))
  const after = messages.filter(message => message.type === 'task.result').length
  assert.ok(after <= before + 1)
})

test('admin metrics count result notifications and acknowledgements', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' }, resultRetryMs: 60_000 })
  const base = await listen(server)
  t.after(() => server.close())
  const register = async sessionId => (await (await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, namespace: 'org-quant', proof: { type: 'token', value: 'dev-quant' }, card }),
  })).json())
  const requester = await register('s-metrics-requester')
  const worker = await register('s-metrics-worker')

  const socket = new WebSocket(`${base.replace('http', 'ws')}/v1/stream`)
  t.after(() => { try { socket.close() } catch { /* closed */ } })
  const messages = []
  socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: 's-metrics-requester', token: requester.sessionToken }))
  await new Promise(resolve => setTimeout(resolve, 30))

  const dispatched = await (await fetch(`${base}/v1/sessions/s-metrics-worker/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-metrics-requester',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })).json()
  await fetch(`${base}/v1/tasks/${dispatched.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: true }),
  })
  const deadline = Date.now() + 1_000
  while (!messages.some(message => message.type === 'task.result') && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  socket.send(JSON.stringify({ type: 'task.result.ack', taskId: dispatched.taskId }))

  const failed = await (await fetch(`${base}/v1/sessions/s-metrics-worker/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-metrics-requester',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'fail' } }),
  })).json()
  await fetch(`${base}/v1/tasks/${failed.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: false, summary: 'timed out', failureKind: 'timeout' }),
  })

  await new Promise(resolve => setTimeout(resolve, 50))
  const metrics = await (await fetch(`${base}/v1/admin/metrics`)).json()
  assert.ok(metrics.resultNotifyAttempts >= 1)
  assert.ok(metrics.resultNotifyDelivered >= 1)
  assert.equal(metrics.resultAck, 1)
  assert.ok(metrics.resultLatencyCount >= 1)
  assert.equal(metrics.failureKinds.timeout, 1)
  assert.equal(typeof metrics.window.p50, 'number')
  assert.equal(typeof metrics.window.p95, 'number')
  assert.ok(metrics.window.count >= 2)
  const invalid = await (await fetch(`${base}/v1/sessions/s-metrics-worker/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-collab-session-id': 's-metrics-requester',
      authorization: `Bearer ${requester.sessionToken}`,
    },
    body: JSON.stringify({ task: { instruction: 'invalid-kind' } }),
  })).json()
  await fetch(`${base}/v1/tasks/${invalid.taskId}/result`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${worker.sessionToken}` },
    body: JSON.stringify({ ok: false, failureKind: 'nonsense' }),
  })
  const afterInvalid = await (await fetch(`${base}/v1/admin/metrics`)).json()
  assert.equal(afterInvalid.failureKinds.failed, 1)
  const prometheus = await (await fetch(`${base}/metrics`)).text()
  assert.match(prometheus, /collab_result_acked 1/u)
  assert.match(prometheus, /collab_task_result_latency_ms_count 3/u)
  assert.match(prometheus, /collab_task_result_latency_ms_bucket\{le="\+Inf"\} 3/u)
  assert.match(prometheus, /collab_task_failures_total\{kind="timeout"\} 1/u)
})
