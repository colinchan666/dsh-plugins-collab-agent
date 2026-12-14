import assert from 'node:assert/strict'
import test from 'node:test'

import { MemoryAuditStore, SqliteAuditStore } from '../src/audit-store.js'
import { openDatabase } from '../src/db.js'

test('audit listing filters, paginates, and sweeps', async () => {
  let now = 1_000
  const store = new MemoryAuditStore({ now: () => now })
  await store.append({ kind: 'dataset.publish', sessionId: 's1', datasetName: 'demo' })
  now = 1_100
  await store.append({ kind: 'dataset.authorize', datasetName: 'demo' })
  now = 1_200
  await store.append({ kind: 'dataset.publish', sessionId: 's2', datasetName: 'other' })

  const publishes = await store.list({ kind: 'dataset.publish', limit: 10 })
  assert.deepEqual(publishes.map(event => event.sessionId), ['s2', 's1'])

  const page = await store.list({ limit: 1, offset: 1 })
  assert.equal(page.length, 1)
  assert.equal(page[0].kind, 'dataset.authorize')

  await store.sweep(150, 1_300)
  const remaining = await store.list({ limit: 10 })
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].datasetName, 'other')
})


test('sqlite audit listing filters and paginates in SQL', async () => {
  const db = openDatabase(':memory:')
  try {
    const store = new SqliteAuditStore({ db, now: () => 1_000 })
    await store.append({ kind: 'dataset.publish', sessionId: 's1', datasetName: 'demo' })
    await store.append({ kind: 'dataset.authorize', datasetName: 'demo' })
    await store.append({ kind: 'dataset.publish', sessionId: 's2', datasetName: 'other' })

    const publishes = await store.list({ kind: 'dataset.publish', limit: 10 })
    assert.deepEqual(publishes.map(event => event.sessionId), ['s2', 's1'])

    const page = await store.list({ limit: 1, offset: 1 })
    assert.equal(page.length, 1)
    assert.equal(page[0].kind, 'dataset.authorize')

    const byDataset = await store.list({ datasetName: 'demo' })
    assert.equal(byDataset.length, 2)
  } finally {
    db.close()
  }
})
