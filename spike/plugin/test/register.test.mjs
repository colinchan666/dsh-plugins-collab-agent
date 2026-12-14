import assert from 'node:assert/strict'
import test from 'node:test'

import { registerRegistryTools } from '../src/register.mjs'

test('the plugin registers six registry tools', () => {
  const registered = []
  const ctx = { tools: { register: tool => registered.push(tool) } }
  const names = registerRegistryTools(ctx, { registryUrl: 'http://127.0.0.1:1' })
  assert.deepEqual(names, [
    'collab_registry_publish',
    'collab_registry_list',
    'collab_registry_heartbeat',
    'collab_registry_unregister',
    'collab_registry_task',
    'collab_registry_task_result',
  ])
  assert.equal(registered.length, 6)
  for (const tool of registered) {
    assert.equal(typeof tool.execute, 'function')
    assert.equal(typeof tool.description, 'string')
  }
})
