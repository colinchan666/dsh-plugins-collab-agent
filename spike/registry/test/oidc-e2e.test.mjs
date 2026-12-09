import assert from 'node:assert/strict'
import test from 'node:test'

import { createOidcIssuer } from '../../fixtures/oidc-issuer.mjs'
import { createRegistryServer } from '../src/server.js'

const issuer = 'https://issuer.test'
const audience = 'collab-registry'
const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('github oidc is verified against a real HTTP JWKS endpoint', async t => {
  const oidc = createOidcIssuer({ issuer, audience })
  const issuerBase = await listen(oidc.server)
  t.after(() => oidc.server.close())

  const { server } = createRegistryServer({
    oidc: {
      issuer,
      audience,
      jwksUrl: `${issuerBase}/.well-known/jwks.json`,
    },
  })
  const base = await listen(server)
  t.after(() => server.close())

  const token = oidc.issue({
    repository_owner: 'acme',
    sub: 'repo:acme/quant:ref:refs/heads/main',
  })
  const accepted = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId: 's1',
      namespace: 'github:acme',
      proof: { type: 'github-oidc', token },
      card,
    }),
  })
  assert.equal(accepted.status, 201)
  assert.equal((await accepted.json()).sessionId, 's1')

  const rejected = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      namespace: 'github:other',
      proof: { type: 'github-oidc', token },
      card,
    }),
  })
  assert.equal(rejected.status, 403)
})
