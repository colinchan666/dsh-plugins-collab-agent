import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('admin overview requires the registry token and shows sessions and tasks', async t => {
  const { server } = createRegistryServer({
    registryToken: 'secret',
    namespaceTokens: { 'org-quant': 'dev-quant' },
  })
  const base = await listen(server)
  t.after(() => server.close())

  const page = await fetch(`${base}/admin`)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Collab Registry/u)

  const denied = await fetch(`${base}/v1/admin/overview`)
  assert.equal(denied.status, 401)

  const headers = { 'content-type': 'application/json', 'x-registry-token': 'secret' }
  const registered = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId: 's-admin',
      namespace: 'org-quant',
      proof: { type: 'token', value: 'dev-quant' },
      card,
    }),
  })
  assert.equal(registered.status, 201)

  const dispatched = await fetch(`${base}/v1/sessions/s-admin/tasks`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ task: { instruction: 'ok' } }),
  })
  const { taskId } = await dispatched.json()

  const overview = await fetch(`${base}/v1/admin/overview`, {
    headers: { 'x-registry-token': 'secret' },
  })
  assert.equal(overview.status, 200)
  const data = await overview.json()
  assert.ok(data.sessions.some(session => session.sessionId === 's-admin'))
  assert.ok(data.tasks.some(task => task.taskId === taskId && task.status === 'dispatched'))
})
