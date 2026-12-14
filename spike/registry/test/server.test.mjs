import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

const card = {
  name: 'quant-researcher',
  skills: [{ id: 'data.produce' }],
  extensions: { org: 'org-quant', labels: { team: 'quant' } },
}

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

test('register, discover, heartbeat, and evict', async t => {
  let now = 1_000_000
  const { server } = createRegistryServer({
    now: () => now,
    leaseSeconds: 1,
    staleMultiplier: 2,
    namespaceTokens: { 'org-quant': 'dev-quant' },
  })
  const base = await listen(server)
  t.after(() => server.close())

  const registration = await post(base, '/v1/sessions', {
    sessionId: 's1',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
  })
  assert.equal(registration.status, 201)
  const registered = await registration.json()
  assert.ok(registered.sessionToken)

  const listed = await (await fetch(`${base}/v1/sessions?skill=data.produce`)).json()
  assert.equal(listed.sessions.length, 1)
  assert.equal(listed.sessions[0].sessionId, 's1')

  const heartbeat = await post(base, '/v1/sessions/s1/heartbeat', {}, {
    authorization: `Bearer ${registered.sessionToken}`,
  })
  assert.equal(heartbeat.status, 202)
  assert.equal(heartbeat.headers.get('retry-after'), '1')

  now += 3_000
  const evicted = await (await fetch(`${base}/v1/sessions`)).json()
  assert.equal(evicted.sessions.length, 0)
})

test('namespace proof is enforced', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const response = await post(base, '/v1/sessions', {
    namespace: 'org-quant',
    proof: { type: 'token', value: 'wrong' },
    card,
  })
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error.code, 'NAMESPACE_UNVERIFIED')
})

test('an unreachable card is rejected', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const response = await post(base, '/v1/sessions', {
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
    cardUrl: 'http://127.0.0.1:1/agent-card.json',
  })
  assert.equal(response.status, 422)
  assert.equal((await response.json()).error.code, 'CARD_UNREACHABLE')
})

test('duplicate registration conflicts', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const body = {
    sessionId: 's1',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
  }
  assert.equal((await post(base, '/v1/sessions', body)).status, 201)
  const duplicate = await post(base, '/v1/sessions', body)
  assert.equal(duplicate.status, 409)
  assert.equal((await duplicate.json()).error.code, 'SESSION_CONFLICT')
})

test('well-known agents returns the registered cards', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  await post(base, '/v1/sessions', {
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
  })
  const discovered = await (await fetch(`${base}/.well-known/agents`)).json()
  assert.equal(discovered.agents.length, 1)
  assert.equal(discovered.agents[0].name, 'quant-researcher')
})


test('github oidc proof registers a github namespace', async t => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }
  const now = 1_700_000_000_000
  const issuer = 'https://token.actions.githubusercontent.com'
  const audience = 'collab-registry'
  const claims = { iss: issuer, aud: audience, exp: Math.floor(now / 1000) + 60, repository_owner: 'acme' }
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k1' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), privateKey).toString('base64url')
  const token = `${header}.${body}.${signature}`
  const { server } = createRegistryServer({
    now: () => now,
    oidc: {
      issuer,
      audience,
      jwksUrl: 'https://example.test/jwks',
      fetchImpl: async () => new Response(JSON.stringify({ keys: [jwk] })),
      now: () => now,
    },
  })
  const base = await listen(server)
  t.after(() => server.close())

  const accepted = await post(base, '/v1/sessions', {
    namespace: 'github:acme',
    proof: { type: 'github-oidc', token },
    card,
  })
  assert.equal(accepted.status, 201)

  const rejected = await post(base, '/v1/sessions', {
    namespace: 'github:other',
    proof: { type: 'github-oidc', token },
    card,
  })
  assert.equal(rejected.status, 403)
})
