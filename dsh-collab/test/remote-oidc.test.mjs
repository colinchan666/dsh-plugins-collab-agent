import assert from 'node:assert/strict'
import test from 'node:test'

import { RemoteRegistry, githubOidcToken } from '../lib/remote-registry.js'

class FakeSocket {
  addEventListener() {}
  send() {}
  close() {}
}

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }
}

test('githubOidcToken exchanges the Actions request for an ID token', async () => {
  let request
  const token = await githubOidcToken({
    audience: 'dsh-collab',
    env: {
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://actions.example/token',
      ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
    },
    fetchImpl: async (url, init) => {
      request = { url: String(url), init }
      return response(200, { value: 'oidc-jwt' })
    },
  })
  assert.equal(token, 'oidc-jwt')
  assert.match(request.url, /audience=dsh-collab/u)
  assert.equal(request.init.headers.authorization, 'Bearer request-token')
})

test('github-oidc proof resolves a token before registration', async () => {
  let registration
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'github:acme',
    namespace: 'github:acme',
    proof: { type: 'github-oidc', audience: 'dsh-collab' },
    WebSocketImpl: FakeSocket,
    oidcTokenProvider: async () => 'oidc-jwt',
    fetchImpl: async (url, init) => {
      registration = { url: String(url), body: JSON.parse(init.body) }
      return response(201, { sessionToken: 'session-token', epoch: 1, retryAfter: 60 })
    },
  })
  await registry.register({ sessionId: 'session-1', preset: 'collab' })
  assert.equal(registration.url.endsWith('/v1/sessions'), true)
  assert.equal(registration.body.proof.type, 'github-oidc')
  assert.equal(registration.body.proof.token, 'oidc-jwt')
})

test('a persisted session token resumes registration via heartbeat', async () => {
  let stored = 'persisted-token'
  const requests = []
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'org-quant',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    WebSocketImpl: FakeSocket,
    tokenStore: {
      read: async () => stored,
      write: async (_sessionId, token) => { stored = token },
      delete: async () => { stored = undefined },
    },
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), method: init.method, authorization: init.headers.authorization })
      return response(200, { sessionId: 'session-1', retryAfter: 60 })
    },
  })
  const result = await registry.register({ sessionId: 'session-1', preset: 'collab' })
  assert.equal(result.resumed, true)
  assert.equal(requests.length, 1)
  assert.match(requests[0].url, /\/v1\/sessions\/session-1\/heartbeat$/u)
  assert.equal(requests[0].authorization, 'Bearer persisted-token')
  await registry.close()
})

test('an expired persisted token is discarded and a fresh registration happens', async () => {
  let deleted = false
  let registration = false
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'org-quant',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    WebSocketImpl: FakeSocket,
    tokenStore: {
      read: async () => 'expired-token',
      write: async () => {},
      delete: async () => { deleted = true },
    },
    fetchImpl: async url => {
      if (String(url).endsWith('/heartbeat')) return response(401, { error: { code: 'INVALID_SESSION_TOKEN' } })
      registration = true
      return response(201, { sessionToken: 'fresh-token', epoch: 1, retryAfter: 60 })
    },
  })
  const result = await registry.register({ sessionId: 'session-1', preset: 'collab' })
  assert.equal(deleted, true)
  assert.equal(registration, true)
  assert.equal(result.sessionToken, 'fresh-token')
  await registry.close()
})
