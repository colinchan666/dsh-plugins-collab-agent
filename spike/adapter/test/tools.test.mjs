import assert from 'node:assert/strict'
import test from 'node:test'

import { createRegistryServer } from '../../registry/src/server.js'
import { createRegistryTools } from '../src/tools.mjs'

const card = { name: 'quant-researcher', skills: [{ id: 'data.produce' }] }

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('the adapter publishes, lists, heartbeats, and unregisters', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const tools = createRegistryTools({ registryUrl: base })
  const byName = name => tools.find(tool => tool.name === name)

  const published = JSON.parse(await byName('collab_registry_publish').execute({
    sessionId: 's1',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
  }))
  assert.equal(published.sessionId, 's1')
  assert.equal(typeof published.retryAfter, 'number')

  const listed = JSON.parse(await byName('collab_registry_list').execute({ skill: 'data.produce' }))
  assert.equal(listed.sessions.length, 1)
  assert.equal(listed.sessions[0].card.name, card.name)

  const heartbeat = JSON.parse(await byName('collab_registry_heartbeat').execute({ sessionId: 's1' }))
  assert.equal(typeof heartbeat.retryAfter, 'number')

  const unregistered = JSON.parse(await byName('collab_registry_unregister').execute({ sessionId: 's1' }))
  assert.deepEqual(unregistered, { ok: true })
  const after = JSON.parse(await byName('collab_registry_list').execute({}))
  assert.equal(after.sessions.length, 0)
})

test('the adapter reports offline task dispatch', async t => {
  const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
  const base = await listen(server)
  t.after(() => server.close())

  const tools = createRegistryTools({ registryUrl: base })
  const byName = name => tools.find(tool => tool.name === name)
  await byName('collab_registry_publish').execute({
    sessionId: 's2',
    namespace: 'org-quant',
    proof: { type: 'token', value: 'dev-quant' },
    card,
  })
  await assert.rejects(
    byName('collab_registry_task').execute({ sessionId: 's2', task: { kind: 'echo' } }),
    /SESSION_OFFLINE/u,
  )
})
