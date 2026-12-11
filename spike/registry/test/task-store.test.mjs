import assert from 'node:assert/strict'
import test from 'node:test'

import { MemoryTaskStore } from '../src/task-store.js'

test('memory task store tracks ownership, completion, and TTL', async () => {
  let now = 1_000
  const store = new MemoryTaskStore({ now: () => now })
  await store.setTask('t1', 's1')
  assert.equal(await store.getTaskOwner('t1'), 's1')
  assert.deepEqual(await store.activeCounts(), { s1: 1 })
  await store.setResult('t1', { ok: true, at: now, summary: 'done', artifacts: ['out/a.txt'] })
  assert.deepEqual(await store.getResult('t1'), { ok: true, at: now, summary: 'done', artifacts: ['out/a.txt'] })
  assert.equal(store.tasks.get('t1').status, 'completed')
  await store.setStatus('t1', 'cancelled')
  assert.equal(store.tasks.get('t1').status, 'cancelled')
  assert.deepEqual(await store.activeCounts(), {})

  now = 2_000
  await store.sweep(500)
  assert.equal(await store.getTaskOwner('t1'), undefined)
  assert.equal(await store.getResult('t1'), undefined)
})
