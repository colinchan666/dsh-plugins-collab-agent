import assert from 'node:assert/strict'
import test from 'node:test'

import { createSessionDirectory } from '../lib/session-directory.js'

test('the session directory is the single metadata projection', () => {
  const registry = new Map([
    ['session-a', { sessionId: 'session-a', preset: 'supervisor', title: 'A' }],
    ['session-b', { sessionId: 'session-b', preset: 'collab', title: null }],
  ])
  const sessions = new Map([
    ['session-b', { id: 'session-b' }],
  ])
  const directory = createSessionDirectory({
    registry: { get: id => registry.get(id), list: () => [...registry.values()] },
    sessions: { get: id => sessions.get(id) },
    sessionTitle: { get: session => ({ title: `live-${session.id}` }) },
    agents: { get: () => undefined },
  })
  assert.deepEqual(directory.get('session-a'), {
    sessionId: 'session-a', title: null, preset: null, metadataReady: false, archived: false, online: false, missing: false, blank: false, workspace: null,
  })
  assert.equal(directory.get('session-b').title, 'live-session-b')
  assert.equal(directory.getMany(['session-a', 'session-missing']).size, 1)
  assert.equal(directory.list().length, 2)
})

test('the session directory hydrates titles from persisted session queries', async () => {
  const registry = new Map([
    ['session-a', { sessionId: 'session-a', preset: 'collab', title: null, archived: true }],
  ])
  const directory = createSessionDirectory({
    registry: { get: id => registry.get(id), list: () => [...registry.values()] },
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: { readTitle: async id => ({ title: `persisted-${id}` }) },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').title, 'persisted-session-a')
  assert.equal(directory.get('session-a').archived, true)
})

test('the session directory merges the workspace archive set', () => {
  const registry = new Map([
    ['session-a', { sessionId: 'session-a', preset: 'collab', title: 'A' }],
  ])
  const directory = createSessionDirectory({
    registry: { get: id => registry.get(id), list: () => [...registry.values()] },
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    archivedSessionIds: () => new Set(['session-a']),
    agents: { get: () => undefined },
  })
  assert.equal(directory.get('session-a').archived, true)
})

test('the session directory hydrates presets from session queries', async () => {
  const registry = new Map([
    ['session-a', { sessionId: 'session-a', workdir: '/tmp/a' }],
  ])
  const directory = createSessionDirectory({
    registry: { get: id => registry.get(id), list: () => [...registry.values()] },
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: {
      readTitle: async () => undefined,
      inspectSession: async (id, read) => read({ id }),
    },
    agentPresets: { presetForSession: () => 'supervisor' },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').preset, 'supervisor')
})

test('the session directory hydrates presets through observeSession on 0.3', async () => {
  const registry = new Map([
    ['session-a', { sessionId: 'session-a', workdir: '/tmp/a' }],
  ])
  const directory = createSessionDirectory({
    registry: { get: id => registry.get(id), list: () => [...registry.values()] },
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: {
      readTitle: async () => undefined,
      observeSession: async () => ({
        projections: { values: { agentPreset: 'collab' } },
        [Symbol.dispose]() {},
      }),
    },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').preset, 'collab')
  assert.equal(directory.get('session-a').metadataReady, true)
})

test('the directory prunes non-collaboration entries in one batch', async () => {
  const entries = new Map([
    ['session-a', { sessionId: 'session-a' }],
    ['session-b', { sessionId: 'session-b' }],
  ])
  const batches = []
  const registry = {
    get: id => entries.get(id),
    list: () => [...entries.values()],
    ignoreMany: ids => batches.push(['ignore', ids]),
    removeMany: ids => { batches.push(['remove', ids]); for (const id of ids) entries.delete(id) },
  }
  const directory = createSessionDirectory({
    registry,
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: { readTitle: async () => undefined, inspectSession: async (id, read) => read({ id, header: { agentPreset: id === 'session-a' ? 'standard' : 'collab' } }) },
    agentPresets: { presetForSession: () => null },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').metadataReady, true)
  assert.equal(directory.get('session-b').metadataReady, true)
  assert.equal(directory.prune(), 1)
  assert.deepEqual(batches, [['ignore', ['session-a']], ['remove', ['session-a']]])
  assert.equal(entries.has('session-a'), false)
  assert.equal(entries.has('session-b'), true)
})

test('the directory marks entries missing when the persisted session corpus lacks them', async () => {
  const entries = new Map([
    ['session-a', { sessionId: 'session-a' }],
    ['session-b', { sessionId: 'session-b' }],
  ])
  const batches = []
  const registry = {
    get: id => entries.get(id),
    list: () => [...entries.values()],
    ignoreMany: ids => batches.push(['ignore', ids]),
    removeMany: ids => { batches.push(['remove', ids]); for (const id of ids) entries.delete(id) },
  }
  const directory = createSessionDirectory({
    registry,
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: { readTitle: async () => undefined, inspectSession: async (id, read) => read({ id }) },
    listSessions: async () => [{ header: { id: 'session-b' } }],
    agentPresets: { presetForSession: () => 'collab' },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').missing, true)
  assert.equal(directory.get('session-b').missing, false)
  assert.equal(directory.prune(), 1)
  assert.deepEqual(batches, [['ignore', ['session-a']], ['remove', ['session-a']]])
})

test('live sessions are never marked missing', async () => {
  const entries = new Map([['session-a', { sessionId: 'session-a' }]])
  const registry = {
    get: id => entries.get(id),
    list: () => [...entries.values()],
    ignoreMany: () => {},
    removeMany: () => {},
  }
  const directory = createSessionDirectory({
    registry,
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: { readTitle: async () => undefined, inspectSession: async (id, read) => read({ id }) },
    listSessions: async () => [],
    agentPresets: { presetForSession: () => 'collab' },
    agents: { get: id => id === 'session-a' ? {} : undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').missing, false)
  assert.equal(directory.prune(), 0)
})

test('blank sessions from the sessionListMetadata projection are exposed', async () => {
  const entries = new Map([['session-a', { sessionId: 'session-a' }]])
  const registry = {
    get: id => entries.get(id),
    list: () => [...entries.values()],
    ignoreMany: () => {},
    removeMany: () => {},
  }
  const directory = createSessionDirectory({
    registry,
    sessions: { get: () => undefined },
    sessionTitle: { get: () => undefined },
    sessionQuery: { readTitle: async () => undefined, inspectSession: async (id, read) => read({ id }) },
    projections: () => ({ snapshot: (_session, keys) => ({ values: { sessionListMetadata: { blank: true, lastPromptAt: null } } }) }),
    agentPresets: { presetForSession: () => 'collab' },
    agents: { get: () => undefined },
  })
  await directory.hydrate()
  assert.equal(directory.get('session-a').blank, true)
})
