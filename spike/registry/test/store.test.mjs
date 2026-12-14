import assert from 'node:assert/strict'
import test from 'node:test'

import { RegistryStore } from '../src/store.js'

const card = (overrides = {}) => ({
  name: 'quant',
  skills: [{ id: 'data.produce' }],
  extensions: { labels: { team: 'quant' } },
  ...overrides,
})

test('register and list an available session', () => {
  let now = 1_000
  const store = new RegistryStore({ now: () => now, leaseSeconds: 60, staleMultiplier: 3 })
  const { token } = store.register({ sessionId: 's1', namespace: 'org-quant', card: card() })
  assert.equal(typeof token, 'string')
  assert.equal(store.list().length, 1)
  assert.equal(store.list()[0].sessionId, 's1')
})

test('heartbeat keeps a session available', () => {
  let now = 1_000
  const store = new RegistryStore({ now: () => now, leaseSeconds: 1, staleMultiplier: 2 })
  const { token } = store.register({ sessionId: 's1', namespace: 'org-quant', card: card() })
  now += 1_500
  assert.equal(store.heartbeat('s1', token).session.sessionId, 's1')
  now += 1_500
  assert.equal(store.list().length, 1)
})

test('stale sessions are evicted', () => {
  let now = 1_000
  const store = new RegistryStore({ now: () => now, leaseSeconds: 1, staleMultiplier: 2 })
  store.register({ sessionId: 's1', namespace: 'org-quant', card: card() })
  now += 3_000
  assert.equal(store.list().length, 0)
  assert.equal(store.sweep(), 1)
})

test('conflict requires replace and fences the old token', () => {
  const store = new RegistryStore({ leaseSeconds: 60 })
  const first = store.register({ sessionId: 's1', namespace: 'org-quant', card: card() })
  assert.throws(() => store.register({ sessionId: 's1', namespace: 'org-quant', card: card() }), /already registered/u)
  const second = store.register({ sessionId: 's1', namespace: 'org-quant', card: card(), replace: true })
  assert.equal(second.epoch, 2)
  assert.throws(() => store.heartbeat('s1', first.token), /invalid session token/u)
  assert.equal(store.heartbeat('s1', second.token).session.sessionId, 's1')
})

test('discovery filters by skill and label', () => {
  const store = new RegistryStore({ leaseSeconds: 60 })
  store.register({ sessionId: 's1', namespace: 'org-quant', card: card() })
  store.register({
    sessionId: 's2',
    namespace: 'org-quant',
    card: card({ name: 'risk', skills: [{ id: 'risk.audit' }], extensions: { labels: { team: 'risk' } } }),
  })
  assert.deepEqual(store.list({ skill: 'data.produce' }).map(item => item.sessionId), ['s1'])
  assert.deepEqual(store.list({ label: 'team=risk' }).map(item => item.sessionId), ['s2'])
  assert.equal(store.list({ label: 'team' }).length, 2)
})
