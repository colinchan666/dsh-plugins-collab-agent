import assert from 'node:assert/strict'
import test from 'node:test'

import { ScopedAgentToolRegistry } from '../lib/agent-tools.js'

test('scoped agent registry hides tools until added per Agent', () => {
  const registry = new ScopedAgentToolRegistry()
  registry.register({ name: 'alpha' })
  registry.register({ name: 'beta' })
  const agentA = {}
  const agentB = {}

  assert.equal(registry.get('alpha', agentA), undefined)
  assert.equal(registry.getAll(agentA).length, 0)
  assert.equal(registry.getAll(undefined).length, 2)

  registry.set(agentA, ['alpha'])
  assert.equal(registry.get('alpha', agentA).name, 'alpha')
  assert.equal(registry.get('beta', agentA), undefined)
  assert.deepEqual(registry.getAll(agentA).map(tool => tool.name), ['alpha'])

  registry.set(agentB, ['beta'])
  assert.deepEqual(registry.getAll(agentB).map(tool => tool.name), ['beta'])
  assert.equal(registry.get('alpha', agentA).name, 'alpha')
})

test('unknown tool names are rejected', () => {
  const registry = new ScopedAgentToolRegistry()
  registry.register({ name: 'alpha' })
  assert.throws(() => registry.set({}, ['missing']), /unregistered/u)
})
