import assert from 'node:assert/strict'
import test from 'node:test'

import { RemoteRegistry } from '../lib/remote-registry.js'

class FakeSocket {
  addEventListener() {}
  send() {}
  close() {}
}

function response(status, payload) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload }
}

test('registering a dataset sends the session token and namespace header', async () => {
  const requests = []
  const registry = new RemoteRegistry({
    url: 'http://127.0.0.1:1',
    orgId: 'org-quant',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    WebSocketImpl: FakeSocket,
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined })
      if (String(url).endsWith('/v1/sessions')) return response(201, { sessionToken: 'session-token', epoch: 1, retryAfter: 60 })
      return response(200, { dataset: { datasetName: 'demo' } })
    },
  })
  await registry.register({ sessionId: 'session-1', preset: 'collab' })
  await registry.registerDataset('session-1', {
    datasetName: 'demo',
    version: 'v1',
    visibility: 'namespace',
  })
  const put = requests.find(request => request.method === 'PUT')
  assert.ok(put)
  assert.equal(put.url, 'http://127.0.0.1:1/v1/datasets/demo')
  assert.equal(put.headers.authorization, 'Bearer session-token')
  assert.equal(put.headers['x-collab-session-id'], 'session-1')
  assert.deepEqual(put.body, { version: 'v1', visibility: 'namespace' })
  await registry.close()
})


test('the agent card advertises owned datasets as skills', async () => {
  const { buildAgentCard } = await import('../lib/remote-registry.js')
  const card = buildAgentCard({
    sessionId: 'session-1',
    preset: 'collab',
    orgId: 'org-quant',
    registryUrl: 'http://127.0.0.1:8787',
    datasets: ['quant-sales'],
  })
  assert.ok(card.skills.some(skill => skill.id === 'dataset:quant-sales'))
})
