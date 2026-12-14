import assert from 'node:assert/strict'
import test from 'node:test'

import { PostgresStore } from '../src/postgres-store.js'

const url = process.env.COLLAB_PG_URL
const skip = url === undefined ? 'COLLAB_PG_URL is not set' : false

test('postgres store implements the session lifecycle', { skip }, async t => {
  const store = await PostgresStore.connect({ connectionString: url })
  t.after(() => store.close())
  await store.pool.query('DELETE FROM sessions')

  const { token } = await store.register({
    sessionId: 'pg-1',
    namespace: 'org-quant',
    card: { name: 'pg', skills: [{ id: 'data.produce' }] },
  })
  assert.equal((await store.list()).length, 1)
  assert.equal((await store.list({ skill: 'data.produce' }))[0].sessionId, 'pg-1')
  assert.equal((await store.heartbeat('pg-1', token)).session.sessionId, 'pg-1')

  await assert.rejects(
    store.register({ sessionId: 'pg-1', namespace: 'org-quant', card: { name: 'pg' } }),
    /already registered/u,
  )
  const replaced = await store.register({
    sessionId: 'pg-1',
    namespace: 'org-quant',
    card: { name: 'pg' },
    replace: true,
  })
  assert.equal(replaced.epoch, 2)
  await assert.rejects(store.heartbeat('pg-1', token), /invalid session token/u)
  assert.equal(await store.remove('pg-1', replaced.token), true)
  assert.equal((await store.list()).length, 0)
})

test('postgres store sweeps stale sessions', { skip }, async t => {
  const store = await PostgresStore.connect({ connectionString: url, leaseSeconds: 1, staleMultiplier: 2 })
  t.after(() => store.close())
  await store.pool.query('DELETE FROM sessions')
  await store.register({ sessionId: 'pg-stale', namespace: 'org-quant', card: { name: 'pg' } })
  await new Promise(resolve => setTimeout(resolve, 2_100))
  assert.equal(await store.sweep(), 1)
  assert.equal(await store.get('pg-stale'), undefined)
})
