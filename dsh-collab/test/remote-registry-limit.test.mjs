import assert from 'node:assert/strict'
import test from 'node:test'

import { RemoteRegistry } from '../lib/remote-registry.js'

test('remote registry rejects payloads above the control-plane limit', async () => {
  let requests = 0
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'org-quant',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    fetchImpl: async () => {
      requests += 1
      return { ok: true, json: async () => ({ ok: true }) }
    },
  })
  await assert.rejects(
    () => registry.task('session-x', { data: 'x'.repeat(65 * 1024) }),
    /control-plane limit is 65536 bytes/u,
  )
  assert.equal(requests, 0)
})

test('remote registry allows small control payloads', async () => {
  let requests = 0
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'org-quant',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    fetchImpl: async () => {
      requests += 1
      return { ok: true, json: async () => ({ taskId: 'task-1', queued: false }) }
    },
  })
  const result = await registry.task('session-x', { instruction: 'ok' })
  assert.equal(result.taskId, 'task-1')
  assert.equal(requests, 1)
})
