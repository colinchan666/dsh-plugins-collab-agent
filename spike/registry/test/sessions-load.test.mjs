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
