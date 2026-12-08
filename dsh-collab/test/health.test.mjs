import assert from 'node:assert/strict'
import test from 'node:test'

import { collectHealth } from '../lib/health.js'

test('the health projection counts invalid collaboration state', () => {
  const health = collectHealth({
    sessionId: 'session-a',
    registryEntries: [
      { sessionId: 'session-a', preset: 'supervisor' },
      { sessionId: 'session-b', preset: 'collab' },
      { sessionId: 'session-c', preset: 'standard' },
    ],
    relationships: [
      { supervisor: 'session-a', worker: 'session-b' },
      { supervisor: 'session-a', worker: 'session-c' },
    ],
    grants: [
      { from: 'session-a', to: 'session-b' },
      { from: 'session-a', to: 'session-c' },
    ],
    tasks: [{ status: 'open' }, { status: 'closed' }],
    requests: [{ supervisor: 'session-a', status: 'accepted' }],
    auditEntries: 3,
    isSupervisor: true,
  })
  assert.equal(health.invalidRelationships, 1)
  assert.equal(health.invalidGrants, 1)
  assert.equal(health.activeTasks, 1)
  assert.equal(health.activeRequests, 1)
})

test('the health projection reports blank and stale blank sessions', () => {
  const now = 1796000000000
  const day = 24 * 60 * 60 * 1000
  const health = collectHealth({
    sessionId: 'session-self',
    registryEntries: [
      { sessionId: 'session-old', updatedAt: now - 8 * day },
      { sessionId: 'session-new', updatedAt: now - 1 * day },
    ],
    relationships: [], grants: [], tasks: [], requests: [], auditEntries: 0, isSupervisor: false,
    sessions: [
      { sessionId: 'session-old', blank: true },
      { sessionId: 'session-new', blank: true },
      { sessionId: 'session-active', blank: false },
    ],
    selfSession: { sessionId: 'session-self', preset: 'collab', metadataReady: true, missing: false, blank: false },
    now,
  })
  assert.equal(health.ghosts.blank, 2)
  assert.equal(health.ghosts.staleBlank, 1)
  assert.deepEqual(health.ghosts.staleBlankSessions, ['session-old'])
  assert.equal(health.preset.preset, 'collab')
  assert.equal(health.preset.metadataReady, true)
})

test('the health projection includes preset mount and package info', () => {
  const health = collectHealth({
    sessionId: 'session-a',
    registryEntries: [], relationships: [], grants: [], tasks: [], requests: [], auditEntries: 0, isSupervisor: false,
    mount: { id: 'collab', modules: 12, leakedServices: 0 },
    packageInfo: { name: '@xmodelin/dsh-collab-sessions', version: '0.0.23', dir: '/tmp/pkg' },
  })
  assert.equal(health.mount.modules, 12)
  assert.equal(health.package.version, '0.0.23')
})
