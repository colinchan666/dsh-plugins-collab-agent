import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

async function register(base, sessionId, namespace, proof) {
  const response = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId, namespace, proof: { type: 'token', value: proof }, card }),
  })
  assert.equal(response.status, 201)
  return response.json()
}

test('the registry catalogs datasets by the publishing session namespace', async t => {
  const { server } = createRegistryServer({
    namespaceTokens: { 'org-quant': 'quant-token', 'org-other': 'other-token' },
  })
  const base = await listen(server)
  t.after(() => server.close())

  const supervisor = await register(base, 's-sup', 'org-quant', 'quant-token')
  const other = await register(base, 's-other', 'org-other', 'other-token')
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${supervisor.sessionToken}`,
    'x-collab-session-id': 's-sup',
  }

  const published = await fetch(`${base}/v1/datasets/quant-sales`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ version: 'v1', manifestSha256: 'a'.repeat(64) }),
  })
  assert.equal(published.status, 200)
  const catalog = await published.json()
  assert.equal(catalog.dataset.namespace, 'org-quant')
  assert.equal(catalog.dataset.ownerSessionId, 's-sup')

  const listed = await fetch(`${base}/v1/datasets`, {
    headers: { authorization: `Bearer ${supervisor.sessionToken}`, 'x-collab-session-id': 's-sup' },
  })
  assert.equal(listed.status, 200)
  assert.ok((await listed.json()).datasets.some(dataset => dataset.datasetName === 'quant-sales'))

  const allowed = await fetch(`${base}/v1/datasets/quant-sales`, {
    headers: { authorization: `Bearer ${supervisor.sessionToken}`, 'x-collab-session-id': 's-sup' },
  })
  assert.equal(allowed.status, 200)

  const denied = await fetch(`${base}/v1/datasets/quant-sales`, {
    headers: { authorization: `Bearer ${other.sessionToken}`, 'x-collab-session-id': 's-other' },
  })
  assert.equal(denied.status, 403)

  const authorize = await fetch(`${base}/v1/datasets/quant-sales/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: 'org-other' }),
  })
  assert.equal(authorize.status, 200)
  assert.equal((await authorize.json()).allow, false)

  const acl = await fetch(`${base}/v1/datasets/quant-sales/acl`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ subjectType: 'namespace', subjectId: 'org-other' }),
  })
  assert.equal(acl.status, 200)

  const shared = await fetch(`${base}/v1/datasets/quant-sales/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ namespace: 'org-other' }),
  })
  assert.equal((await shared.json()).allow, true)

  const cardUpdate = await fetch(`${base}/v1/sessions/s-sup/card`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ card: { ...card, skills: [{ id: 'dataset:quant-sales' }] } }),
  })
  assert.equal(cardUpdate.status, 200)
  const sessions = await (await fetch(`${base}/v1/sessions`)).json()
  assert.ok(sessions.sessions.find(session => session.sessionId === 's-sup').card.skills.some(skill => skill.id === 'dataset:quant-sales'))

  const unauthenticated = await fetch(`${base}/v1/datasets`, { headers: {} })
  assert.equal(unauthenticated.status, 401)

  const overview = await fetch(`${base}/v1/admin/overview`)
  assert.equal(overview.status, 200)
  const admin = await overview.json()
  assert.ok(admin.datasets.some(dataset => dataset.datasetName === 'quant-sales'))
  assert.ok(admin.audit.some(event => event.kind === 'dataset.publish' && event.datasetName === 'quant-sales'))
  assert.ok(admin.audit.some(event => event.kind === 'dataset.authorize'))

  const auditPage = await fetch(`${base}/v1/admin/audit?kind=dataset.publish&limit=1`)
  assert.equal(auditPage.status, 200)
  const events = (await auditPage.json()).events
  assert.equal(events.length, 1)
  assert.equal(events[0].kind, 'dataset.publish')
})
