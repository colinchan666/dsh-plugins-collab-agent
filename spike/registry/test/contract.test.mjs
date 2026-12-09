import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }
const proof = { type: 'token', value: 'dev-quant' }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

function post(base, path, body, headers = {}) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

async function expectError(response, status, code) {
  assert.equal(response.status, status)
  const body = await response.json()
  assert.equal(body.error.code, code)
  assert.equal(typeof body.error.message, 'string')
  return body
}

test('contract: session lifecycle', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const created = await post(base, '/v1/sessions', {
    sessionId: 's1',
    namespace: 'org-quant',
    proof,
    leaseSeconds: 30,
    card,
  })
  assert.equal(created.status, 201)
  assert.match(created.headers.get('content-type') ?? '', /application\/json/u)
  assert.equal(created.headers.get('retry-after'), '30')
  const registered = await created.json()
  assert.equal(registered.sessionId, 's1')
  assert.equal(typeof registered.sessionToken, 'string')
  assert.equal(typeof registered.epoch, 'number')
  assert.equal(typeof registered.retryAfter, 'number')

  const listed = await (await fetch(`${base}/v1/sessions`)).json()
  assert.ok(Array.isArray(listed.sessions))
  const session = listed.sessions[0]
  assert.equal(session.sessionId, 's1')
  assert.equal(session.namespace, 'org-quant')
  assert.equal(session.card.name, card.name)
  assert.equal(typeof session.lastHeartbeat, 'number')
  assert.equal(typeof session.leaseSeconds, 'number')
  assert.equal(typeof session.epoch, 'number')

  const heartbeat = await post(base, '/v1/sessions/s1/heartbeat', {}, {
    authorization: `Bearer ${registered.sessionToken}`,
  })
  assert.equal(heartbeat.status, 202)
  assert.equal(heartbeat.headers.get('retry-after'), '30')

  const removed = await fetch(`${base}/v1/sessions/s1`, {
    method: 'DELETE',
    headers: { authorization: `Bearer ${registered.sessionToken}` },
  })
  assert.equal(removed.status, 200)
  assert.deepEqual(await removed.json(), { ok: true })

  await expectError(await fetch(`${base}/v1/sessions/s1`, { method: 'DELETE' }), 404, 'SESSION_NOT_FOUND')
})

test('contract: error envelope', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  await expectError(await post(base, '/v1/sessions', { namespace: 'org-quant', proof, card: {} }), 400, 'INVALID_CARD')
  await expectError(await post(base, '/v1/sessions', { namespace: 'org-quant', proof: { type: 'token', value: 'bad' }, card }), 403, 'NAMESPACE_UNVERIFIED')
  await expectError(await fetch(`${base}/v1/unknown`), 404, 'NOT_FOUND')
  await expectError(await fetch(`${base}/v1/tasks/missing`), 404, 'TASK_NOT_FOUND')

  const invalid = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{',
  })
  await expectError(invalid, 400, 'INVALID_JSON')

  await post(base, '/v1/sessions', { sessionId: 's1', namespace: 'org-quant', proof, card })
  await expectError(
    await post(base, '/v1/sessions/s1/heartbeat', {}, { authorization: 'Bearer wrong' }),
    401,
    'INVALID_SESSION_TOKEN',
  )
  const queued = await post(base, '/v1/sessions/s1/tasks', { task: { kind: 'echo' } })
  assert.equal(queued.status, 202)
  assert.equal((await queued.json()).queued, true)
})

test('contract: discovery exposes A2A cards', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  assert.equal((await post(base, '/v1/sessions', { namespace: 'org-quant', proof, card })).status, 201)
  const discovered = await (await fetch(`${base}/.well-known/agents`)).json()
  assert.ok(Array.isArray(discovered.agents))
  assert.equal(discovered.agents[0].name, card.name)

  const health = await (await fetch(`${base}/health`)).json()
  assert.deepEqual(health, { ok: true })
})
