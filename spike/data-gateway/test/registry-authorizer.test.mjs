import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryAuthorizer } from '../src/registry-authorizer.js'

test('authorizes through the registry and caches the decision', async () => {
  let calls = 0
  let clock = 1_000
  const authorize = createRegistryAuthorizer({
    registryUrl: 'http://registry.test',
    registryToken: 'registry-secret',
    now: () => clock,
    cacheMs: 1_000,
    fetchImpl: async (url, init) => {
      calls += 1
      assert.equal(String(url), 'http://registry.test/v1/datasets/demo/authorize')
      assert.equal(init.headers['x-registry-token'], 'registry-secret')
      assert.deepEqual(JSON.parse(init.body), { namespace: 'org-quant' })
      return { ok: true, json: async () => ({ allow: true, reason: 'namespace' }) }
    },
  })
  assert.equal(await authorize({ namespace: 'org-quant', datasetName: 'demo' }), true)
  assert.equal(await authorize({ namespace: 'org-quant', datasetName: 'demo' }), true)
  assert.equal(calls, 1)
  clock += 1_001
  assert.equal(await authorize({ namespace: 'org-quant', datasetName: 'demo' }), true)
  assert.equal(calls, 2)
})

test('fails closed on registry errors and missing inputs', async () => {
  const authorize = createRegistryAuthorizer({
    registryUrl: 'http://registry.test',
    now: () => 1_000,
    fetchImpl: async () => { throw new Error('down') },
  })
  assert.equal(await authorize({ namespace: 'org-quant', datasetName: 'demo' }), false)
  assert.equal(await authorize({ datasetName: 'demo' }), false)
})
