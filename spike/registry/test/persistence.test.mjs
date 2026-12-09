import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { openDatabase } from '../src/db.js'
import { RegistryStore } from '../src/store.js'

test('sessions survive a store restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-registry-'))
  const file = path.join(dir, 'registry.db')
  try {
    const now = 1_000_000
    const db1 = openDatabase(file)
    const store1 = new RegistryStore({ db: db1, now: () => now })
    const { token } = store1.register({ sessionId: 's1', namespace: 'org-quant', card: { name: 'quant' } })
    db1.close()

    const db2 = openDatabase(file)
    const store2 = new RegistryStore({ db: db2, now: () => now })
    assert.equal(store2.list().length, 1)
    assert.equal(store2.get('s1').token, token)
    assert.equal(store2.heartbeat('s1', token).session.sessionId, 's1')
    db2.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('sweeping removes persisted rows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-registry-'))
  const file = path.join(dir, 'registry.db')
  try {
    let now = 1_000_000
    const db1 = openDatabase(file)
    const store1 = new RegistryStore({ db: db1, now: () => now, leaseSeconds: 1, staleMultiplier: 2 })
    store1.register({ sessionId: 's1', namespace: 'org-quant', card: { name: 'quant' } })
    now += 3_000
    assert.equal(store1.sweep(), 1)
    db1.close()

    const db2 = openDatabase(file)
    const store2 = new RegistryStore({ db: db2, now: () => now, leaseSeconds: 1, staleMultiplier: 2 })
    assert.equal(store2.list().length, 0)
    db2.close()
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
