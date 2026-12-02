import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import test from 'node:test'
import { DataStore } from '../lib/data-store.js'

test('datasets are named by a semantic slug and keep a data spec', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    const dataset = store.create({ name: 'us-equity-daily-panel', displayName: '美股日频面板', owner: 'session-sup' })
    assert.equal(dataset.datasetName, 'us-equity-daily-panel')
    assert.ok(fs.existsSync(path.join(root, 'data', 'us-equity-daily-panel', 'data.json')))
    assert.ok(fs.existsSync(path.join(root, 'data', 'us-equity-daily-panel', 'data_spec.md')))
    assert.throws(() => store.create({ name: 'US Equity Panel', owner: 'session-sup' }), /slug/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('dataset grants and status are persisted', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'macro-rates-daily', owner: 'session-sup' })
    store.grant('macro-rates-daily', 'session-auditor', { read: true, write: false })
    store.setStatus('macro-rates-daily', 'audited')
    const dataset = store.read('macro-rates-daily')
    assert.equal(dataset.status, 'audited')
    assert.deepEqual(dataset.grants, [{ sessionId: 'session-auditor', read: true, write: false }])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('publishing requires audit before a readable current path is exposed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'factor-panel', owner: 'session-sup', freshDate: '2026-11-28' })
    store.grant('factor-panel', 'session-worker', { read: true })
    assert.equal(store.pathFor('factor-panel', 'session-worker'), undefined)
    store.publish('factor-panel', 'v1', { createdBy: 'session-worker', freshDate: '2026-11-28' })
    assert.ok(store.pathFor('factor-panel', 'session-worker').endsWith('versions/v1'))
    store.markAudited('factor-panel', 'v1')
    assert.ok(store.pathFor('factor-panel', 'session-worker').endsWith('versions/v1'))
    assert.equal(store.read('factor-panel').status, 'audited')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a published version can be copied from a writer staging directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'staged-panel', owner: 'session-sup' })
    const staging = store.stagingPath('staged-panel', 'session-writer')
    fs.mkdirSync(staging, { recursive: true })
    fs.writeFileSync(path.join(staging, 'panel.csv'), 'a,b\n1,2\n')
    store.publish('staged-panel', 'v1', { fromSession: 'session-writer' })
    assert.ok(fs.existsSync(path.join(store.versionPath('staged-panel', 'v1'), 'panel.csv')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a supervisor-level writer publishes directly when no auditor exists', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'writer-panel', owner: 'session-sup' })
    store.setWriter('session-sup', 'session-writer')
    const dir = store.beginWrite('session-sup', 'writer-panel', 'session-writer')
    fs.writeFileSync(path.join(dir, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'writer-panel', 'session-writer')
    assert.equal(store.read('writer-panel').status, 'published')
    assert.equal(store.read('writer-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rejected versions are terminal and the next write starts from current', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'audit-panel', owner: 'session-sup' })
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'audit-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'audit-panel', 'session-writer')
    assert.equal(store.read('audit-panel').versions[0].status, 'pending_audit')
    store.auditWrite('session-sup', 'audit-panel', 'v1', 'reject', 'session-auditor')
    assert.equal(store.read('audit-panel').versions[0].status, 'rejected')
    const second = store.beginWrite('session-sup', 'audit-panel', 'session-writer')
    assert.ok(second.endsWith('versions/v2'))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
