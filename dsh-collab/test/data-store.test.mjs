import assert from 'node:assert/strict'
import os from 'node:os'
import crypto from 'node:crypto'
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
    assert.equal(dataset.status, 'draft')
    assert.equal(dataset.currentVersion, null)
    assert.ok(fs.existsSync(path.join(root, 'data', 'us-equity-daily-panel', 'data.json')))
    assert.ok(fs.existsSync(path.join(root, 'data', 'us-equity-daily-panel', 'dataset-spec.md')))
    assert.throws(() => store.create({ name: 'US Equity Panel', owner: 'session-sup' }), /slug/u)
    assert.throws(() => store.create({ name: 'a'.repeat(64), owner: 'session-sup' }), /at most 63 characters/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('hidden control directories are never listed as datasets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'visible-panel', owner: 'session-sup' })
    const hidden = path.join(root, 'data', '.supervisors')
    fs.mkdirSync(hidden, { recursive: true })
    fs.writeFileSync(path.join(hidden, 'data.json'), '{"datasetName":".supervisors"}')
    assert.deepEqual(store.list().map(item => item.datasetName), ['visible-panel'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('datasets are listed only for their owner', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'owned-panel', owner: 'session-sup' })
    store.create({ name: 'other-panel', owner: 'session-other' })
    assert.deepEqual(store.listOwned('session-sup').map(item => item.datasetName), ['owned-panel'])
    assert.deepEqual(store.listOwned('session-other').map(item => item.datasetName), ['other-panel'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a supervisor-level writer publishes directly when no auditor exists', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'writer-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const dir = store.beginWrite('session-sup', 'writer-panel', 'session-writer')
    fs.writeFileSync(path.join(dir, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'writer-panel', 'session-writer')
    assert.equal(store.read('writer-panel').status, 'published')
    assert.equal(store.read('writer-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('only the designated writer can begin and submit a version', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'writer-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    assert.throws(() => store.beginWrite('session-sup', 'writer-panel', 'session-intruder'), /designated data writer/u)
    assert.throws(() => store.submitWrite('session-sup', 'writer-panel', 'session-intruder'), /designated data writer/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an auditor approves a round into a published major and archives the rounds', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'audit-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'audit-panel', 'session-writer')
    assert.ok(first.endsWith(path.join('versions', 'v1.1')))
    fs.writeFileSync(path.join(first, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'audit-panel', 'session-writer')
    assert.equal(store.read('audit-panel').versions.find(item => item.id === 'v1.1').status, 'pending_audit')
    store.auditWrite('session-sup', 'audit-panel', 'v1.1', 'approve', 'session-auditor')
    const metadata = store.read('audit-panel')
    assert.equal(metadata.status, 'published')
    assert.equal(metadata.currentVersion, 'v1')
    assert.equal(metadata.activeRound, null)
    assert.ok(fs.existsSync(path.join(root, 'data', 'audit-panel', 'versions', 'v1')))
    assert.ok(!fs.existsSync(path.join(root, 'data', 'audit-panel', 'versions', 'v1.1')))
    assert.ok(fs.existsSync(path.join(root, 'data', 'audit-panel', 'archive', 'v1', 'v1.1')))
    const round = metadata.versions.find(item => item.id === 'v1.1')
    assert.equal(round.archived, true)
    assert.equal(round.archivePath, 'archive/v1/v1.1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a rejected round closes the line and the next write opens the next round', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'audit-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'audit-panel', 'session-writer')
    assert.ok(first.endsWith(path.join('versions', 'v1.1')))
    fs.writeFileSync(path.join(first, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'audit-panel', 'session-writer')
    store.auditWrite('session-sup', 'audit-panel', 'v1.1', 'reject', 'session-auditor')
    assert.equal(store.read('audit-panel').versions.find(item => item.id === 'v1.1').status, 'rejected')
    const second = store.beginWrite('session-sup', 'audit-panel', 'session-writer')
    assert.ok(second.endsWith(path.join('versions', 'v1.2')))
    assert.equal(store.read('audit-panel').versions.filter(item => item.kind === 'round').length, 2)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a writer resumes a draft but cannot reopen a pending audit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'resume-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const draft = store.beginWrite('session-sup', 'resume-panel', 'session-writer')
    const resumed = store.beginWrite('session-sup', 'resume-panel', 'session-writer')
    assert.equal(resumed, draft)
    store.submitWrite('session-sup', 'resume-panel', 'session-writer')
    assert.equal(store.read('resume-panel').versions.find(item => item.id === 'v1.1').status, 'pending_audit')
    // pending_audit is not resumed as a new draft; the next round is created instead.
    const next = store.beginWrite('session-sup', 'resume-panel', 'session-writer')
    assert.ok(next.endsWith(path.join('versions', 'v1.2')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('setStatus validates dataset status and deprecates', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'deprecate-panel', owner: 'session-sup' })
    assert.throws(() => store.setStatus('deprecate-panel', 'audited'), /invalid dataset status/u)
    store.setStatus('deprecate-panel', 'deprecated')
    assert.equal(store.read('deprecate-panel').status, 'deprecated')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('dataset prefixes are unique across supervisors', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.setPrefix('session-sup-a', 'us-eq')
    store.setPrefix('session-sup-b', 'cn-etf')
    assert.equal(store.supervisorConfig('session-sup-a').datasetPrefix, 'us-eq-')
    assert.equal(store.supervisorConfig('session-sup-b').datasetPrefix, 'cn-etf-')
    assert.throws(() => store.setPrefix('session-sup-b', 'us-eq'), /already in use/u)
    // changing your own prefix to the same normalized value is fine
    store.setPrefix('session-sup-a', 'us-eq-')
    assert.equal(store.supervisorConfig('session-sup-a').datasetPrefix, 'us-eq-')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a published major starts the next major line on begin_write', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'line-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'line-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'x.csv'), 'x')
    store.submitWrite('session-sup', 'line-panel', 'session-writer')
    store.auditWrite('session-sup', 'line-panel', 'v1.1', 'approve', 'session-auditor')
    const next = store.beginWrite('session-sup', 'line-panel', 'session-writer')
    assert.ok(next.endsWith(path.join('versions', 'v2.1')))
    assert.equal(store.read('line-panel').activeRound, 'v2.1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a new round copies content but never the audit directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'copy-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'copy-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'dataset-catalog.json'), '{"rows":[]}')
    fs.mkdirSync(path.join(first, 'audit', 'session-auditor'), { recursive: true })
    fs.writeFileSync(path.join(first, 'audit', 'session-auditor', 'report.md'), 'rejected')
    store.submitWrite('session-sup', 'copy-panel', 'session-writer')
    store.auditWrite('session-sup', 'copy-panel', 'v1.1', 'reject', 'session-auditor')
    const second = store.beginWrite('session-sup', 'copy-panel', 'session-writer')
    assert.ok(fs.existsSync(path.join(second, 'dataset-catalog.json')))
    assert.ok(!fs.existsSync(path.join(second, 'audit')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('legacy v1 documents migrate their version directories into rounds', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'legacy-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const datasetDir = path.join(root, 'data', 'legacy-panel')
    fs.mkdirSync(path.join(datasetDir, 'versions', 'v1'), { recursive: true })
    fs.writeFileSync(path.join(datasetDir, 'versions', 'v1', 'dataset-catalog.json'), '{}')
    const metadata = JSON.parse(fs.readFileSync(path.join(datasetDir, 'data.json'), 'utf8'))
    fs.writeFileSync(path.join(datasetDir, 'data.json'), JSON.stringify({
      ...metadata, version: 1, activeRound: undefined, currentVersion: null,
      versions: [{ id: 'v1', status: 'draft', createdAt: Date.now(), createdBy: 'session-writer', fresh_date: null }],
    }))
    const dir = store.beginWrite('session-sup', 'legacy-panel', 'session-writer')
    assert.ok(dir.endsWith(path.join('versions', 'v1.1')))
    assert.ok(fs.existsSync(path.join(datasetDir, 'versions', 'v1.1')))
    assert.ok(!fs.existsSync(path.join(datasetDir, 'versions', 'v1')))
    assert.equal(store.read('legacy-panel').versions.find(item => item.id === 'v1.1').status, 'draft')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('version paths follow archived rounds while currentPath stays on the major', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'path-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'path-panel', 'session-writer')
    store.submitWrite('session-sup', 'path-panel', 'session-writer')
    store.auditWrite('session-sup', 'path-panel', 'v1.1', 'approve', 'session-auditor')
    assert.ok(first.endsWith(path.join('versions', 'v1.1')))
    assert.ok(store.currentPath('path-panel').endsWith(path.join('versions', 'v1')))
    assert.ok(store.resolveVersionPath('path-panel', 'v1').endsWith(path.join('versions', 'v1')))
    assert.ok(store.resolveVersionPath('path-panel', 'v1.1').endsWith(path.join('archive', 'v1', 'v1.1')))
    assert.equal(store.pendingPath('path-panel'), undefined)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('approving a round publishes the whole content snapshot and excludes audit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'snapshot-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'snapshot-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'dataset-catalog.json'), '{"rows":[]}')
    fs.mkdirSync(path.join(first, 'nested'))
    fs.writeFileSync(path.join(first, 'nested', 'panel.csv'), 'a,b\n')
    fs.mkdirSync(path.join(first, 'audit', 'session-auditor'), { recursive: true })
    fs.writeFileSync(path.join(first, 'audit', 'session-auditor', 'report.md'), 'ok')
    store.submitWrite('session-sup', 'snapshot-panel', 'session-writer')
    store.auditWrite('session-sup', 'snapshot-panel', 'v1.1', 'approve', 'session-auditor')
    const majorDir = path.join(root, 'data', 'snapshot-panel', 'versions', 'v1')
    assert.ok(fs.existsSync(path.join(majorDir, 'dataset-catalog.json')))
    assert.ok(fs.existsSync(path.join(majorDir, 'nested', 'panel.csv')))
    assert.ok(!fs.existsSync(path.join(majorDir, 'audit')))
    const archived = path.join(root, 'data', 'snapshot-panel', 'archive', 'v1', 'v1.1')
    assert.ok(fs.existsSync(path.join(archived, 'audit', 'session-auditor', 'report.md')))
    assert.ok(fs.existsSync(path.join(archived, 'nested', 'panel.csv')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an audit records the conclusion summary and verified evidence hashes', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'evidence-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'evidence-panel', 'session-writer')
    const auditDir = path.join(first, 'audit', 'session-auditor')
    fs.mkdirSync(auditDir, { recursive: true })
    fs.writeFileSync(path.join(auditDir, 'report.md'), '# report\nstep 3 failed\n')
    fs.writeFileSync(path.join(auditDir, 'findings.json'), '[]')
    const hashOf = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    store.submitWrite('session-sup', 'evidence-panel', 'session-writer')
    store.auditWrite('session-sup', 'evidence-panel', 'v1.1', 'reject', 'session-auditor', {
      summary: 'step 3 failed',
      evidence: [
        { path: 'report.md', sha256: hashOf(path.join(auditDir, 'report.md')) },
        { path: 'findings.json', sha256: hashOf(path.join(auditDir, 'findings.json')) },
      ],
    })
    const round = store.read('evidence-panel').versions.find(item => item.id === 'v1.1')
    assert.equal(round.audit.decision, 'reject')
    assert.equal(round.audit.summary, 'step 3 failed')
    assert.deepEqual(round.audit.evidence.map(item => item.path), ['report.md', 'findings.json'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an audit rejects evidence whose hash does not match the stored file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'evidence-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'evidence-panel', 'session-writer')
    const auditDir = path.join(first, 'audit', 'session-auditor')
    fs.mkdirSync(auditDir, { recursive: true })
    fs.writeFileSync(path.join(auditDir, 'report.md'), 'report')
    store.submitWrite('session-sup', 'evidence-panel', 'session-writer')
    assert.throws(() => store.auditWrite('session-sup', 'evidence-panel', 'v1.1', 'approve', 'session-auditor', {
      evidence: [{ path: 'report.md', sha256: '0'.repeat(64) }],
    }), /hash mismatch/u)
    assert.equal(store.read('evidence-panel').versions.find(item => item.id === 'v1.1').status, 'pending_audit')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an audit rejects evidence outside the auditor directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'evidence-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-auditor')
    const first = store.beginWrite('session-sup', 'evidence-panel', 'session-writer')
    fs.mkdirSync(path.join(first, 'audit', 'session-auditor'), { recursive: true })
    store.submitWrite('session-sup', 'evidence-panel', 'session-writer')
    assert.throws(() => store.auditWrite('session-sup', 'evidence-panel', 'v1.1', 'approve', 'session-auditor', {
      evidence: [{ path: '../other/report.md', sha256: 'a'.repeat(64) }],
    }), /relative segments/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

function multiAuditorFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  const store = new DataStore(path.join(root, 'data'))
  store.create({ name: 'multi-panel', owner: 'session-sup' })
  store.setPrefix('session-sup', 'test')
  store.setWriter('session-sup', 'session-writer')
  store.setAuditor('session-sup', 'session-aud-a')
  store.setAuditor('session-sup', 'session-aud-b')
  const draft = store.beginWrite('session-sup', 'multi-panel', 'session-writer')
  store.submitWrite('session-sup', 'multi-panel', 'session-writer')
  return { root, store, draft }
}

test('with the all policy every auditor must approve before publication', () => {
  const { root, store } = multiAuditorFixture()
  try {
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-a')
    assert.equal(store.read('multi-panel').versions.find(item => item.id === 'v1.1').status, 'pending_audit')
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-b')
    const metadata = store.read('multi-panel')
    assert.equal(metadata.currentVersion, 'v1')
    assert.equal(metadata.versions.find(item => item.id === 'v1.1').audits.length, 2)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('the any policy publishes on the first approval', () => {
  const { root, store } = multiAuditorFixture()
  try {
    store.setAuditPolicy('session-sup', 'any')
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-a')
    assert.equal(store.read('multi-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('the majority policy needs more than half of the auditors', () => {
  const { root, store } = multiAuditorFixture()
  try {
    store.setAuditor('session-sup', 'session-aud-c')
    store.setAuditPolicy('session-sup', 'majority')
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-a')
    assert.equal(store.read('multi-panel').versions.find(item => item.id === 'v1.1').status, 'pending_audit')
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-b')
    assert.equal(store.read('multi-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an auditor cannot decide the same round twice', () => {
  const { root, store } = multiAuditorFixture()
  try {
    store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-a')
    assert.throws(() => store.auditWrite('session-sup', 'multi-panel', 'v1.1', 'approve', 'session-aud-a'), /already decided/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('verifyRoundEvidence re-checks archived audit artifacts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'verify-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-aud')
    const draft = store.beginWrite('session-sup', 'verify-panel', 'session-writer')
    const auditDir = path.join(draft, 'audit', 'session-aud')
    fs.mkdirSync(auditDir, { recursive: true })
    fs.writeFileSync(path.join(auditDir, 'report.md'), 'approved')
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(auditDir, 'report.md'))).digest('hex')
    store.submitWrite('session-sup', 'verify-panel', 'session-writer')
    store.auditWrite('session-sup', 'verify-panel', 'v1.1', 'approve', 'session-aud', {
      summary: 'ok',
      evidence: [{ path: 'report.md', sha256: hash }],
    })
    const round = store.read('verify-panel').versions.find(item => item.id === 'v1.1')
    assert.ok(store.verifyRoundEvidence('verify-panel', round).every(item => item.ok))
    const archived = path.join(root, 'data', 'verify-panel', 'archive', 'v1', 'v1.1', 'audit', 'session-aud', 'report.md')
    fs.writeFileSync(archived, 'tampered')
    const results = store.verifyRoundEvidence('verify-panel', round)
    assert.equal(results[0].ok, false)
    assert.equal(results[0].reason, 'hash-mismatch')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rename moves the dataset directory and metadata', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'old-panel', owner: 'session-sup' })
    store.rename('old-panel', 'new-panel')
    assert.ok(!fs.existsSync(path.join(root, 'data', 'old-panel')))
    assert.ok(fs.existsSync(path.join(root, 'data', 'new-panel', 'data.json')))
    assert.equal(store.read('new-panel').datasetName, 'new-panel')
    assert.equal(store.read('old-panel'), undefined)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rename refuses an existing target', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'first-panel', owner: 'session-sup' })
    store.create({ name: 'second-panel', owner: 'session-sup' })
    assert.throws(() => store.rename('first-panel', 'second-panel'), /already exists/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('delete moves the dataset to .deleted and restore brings it back', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'trash-panel', owner: 'session-sup' })
    store.delete('trash-panel')
    assert.equal(store.read('trash-panel'), undefined)
    assert.ok(fs.existsSync(path.join(root, 'data', '.deleted', 'trash-panel', 'data.json')))
    assert.deepEqual(store.listDeleted().map(item => item.datasetName), ['trash-panel'])
    assert.equal(store.list().some(item => item.datasetName === 'trash-panel'), false)
    store.restore('trash-panel')
    assert.ok(fs.existsSync(path.join(root, 'data', 'trash-panel', 'data.json')))
    assert.equal(store.read('trash-panel').datasetName, 'trash-panel')
    assert.deepEqual(store.listDeleted(), [])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('compare reports added, removed, and changed paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'cmp-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const first = store.beginWrite('session-sup', 'cmp-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'dataset-catalog.json'), JSON.stringify({ a: 1, b: 2 }))
    store.submitWrite('session-sup', 'cmp-panel', 'session-writer')
    const second = store.beginWrite('session-sup', 'cmp-panel', 'session-writer')
    fs.writeFileSync(path.join(second, 'dataset-catalog.json'), JSON.stringify({ a: 1, b: 3, c: 4 }))
    store.submitWrite('session-sup', 'cmp-panel', 'session-writer')
    const diff = store.compare('cmp-panel', 'v1', 'v2')
    assert.equal(diff.comparable, true)
    assert.deepEqual(diff.added, ['c'])
    assert.deepEqual(diff.changed, ['b'])
    assert.deepEqual(diff.removed, [])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rollback opens a new round from an existing version and submits it', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'rb-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const first = store.beginWrite('session-sup', 'rb-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'dataset-catalog.json'), JSON.stringify({ a: 1 }))
    store.submitWrite('session-sup', 'rb-panel', 'session-writer')
    const result = store.rollback('session-sup', 'rb-panel', 'session-writer', 'v1')
    assert.equal(result.from, 'v1')
    assert.equal(store.read('rb-panel').currentVersion, 'v2')
    assert.ok(fs.existsSync(path.join(root, 'data', 'rb-panel', 'versions', 'v2', 'dataset-catalog.json')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('rollback refuses while a draft is open', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'rb-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.beginWrite('session-sup', 'rb-panel', 'session-writer')
    assert.throws(() => store.rollback('session-sup', 'rb-panel', 'session-writer', 'v1'), /draft round is already open/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('archiveRetention prunes older major archives', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'), { archiveRetention: 1 })
    store.create({ name: 'ret-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const first = store.beginWrite('session-sup', 'ret-panel', 'session-writer')
    fs.writeFileSync(path.join(first, 'dataset-catalog.json'), '{"v":1}')
    store.submitWrite('session-sup', 'ret-panel', 'session-writer')
    const second = store.beginWrite('session-sup', 'ret-panel', 'session-writer')
    fs.writeFileSync(path.join(second, 'dataset-catalog.json'), '{"v":2}')
    store.submitWrite('session-sup', 'ret-panel', 'session-writer')
    const metadata = store.read('ret-panel')
    const v1Rounds = metadata.versions.filter(item => item.kind === 'round' && item.major === 'v1')
    assert.ok(v1Rounds.length > 0)
    assert.ok(v1Rounds.every(item => item.pruned === true && item.archivePath === null))
    assert.equal(fs.existsSync(path.join(root, 'data', 'ret-panel', 'archive', 'v1')), false)
    assert.ok(fs.existsSync(path.join(root, 'data', 'ret-panel', 'archive', 'v2')))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('manifest lists files with hashes and excludes audit', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'm-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const draft = store.beginWrite('session-sup', 'm-panel', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify({ rows: 1 }))
    fs.writeFileSync(path.join(draft, 'panel.csv'), 'a,b\n1,2\n')
    fs.mkdirSync(path.join(draft, 'audit', 'session-aud'), { recursive: true })
    fs.writeFileSync(path.join(draft, 'audit', 'session-aud', 'report.md'), 'secret')
    store.submitWrite('session-sup', 'm-panel', 'session-writer')
    const manifest = store.manifest('m-panel')
    assert.equal(manifest.version, 'v1')
    const paths = manifest.files.map(file => file.path)
    assert.ok(paths.includes('dataset-catalog.json'))
    assert.ok(paths.includes('panel.csv'))
    assert.ok(!paths.some(name => name === 'audit' || name.startsWith('audit/')))
    const catalog = manifest.files.find(file => file.path === 'dataset-catalog.json')
    assert.equal(catalog.sha256.length, 64)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('share and unshare update sharedWith', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 's-panel', owner: 'session-sup' })
    store.share('s-panel', 'session-other')
    assert.deepEqual(store.read('s-panel').sharedWith, ['session-other'])
    store.share('s-panel', 'session-other')
    assert.deepEqual(store.read('s-panel').sharedWith, ['session-other'])
    store.unshare('s-panel', 'session-other')
    assert.deepEqual(store.read('s-panel').sharedWith, [])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('quality gates reject a draft that misses required fields', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'q-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setQuality('q-panel', { requiredFields: ['metric'], minRows: 2 })
    const draft = store.beginWrite('session-sup', 'q-panel', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify([{ metric: 1 }]))
    assert.throws(() => store.submitWrite('session-sup', 'q-panel', 'session-writer'), /quality check failed/u)
    const stillDraft = store.read('q-panel').versions.find(item => item.kind === 'round' && item.status === 'draft')
    assert.equal(stillDraft.id, 'v1.1')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify([{ metric: 1 }, { metric: 2 }]))
    store.submitWrite('session-sup', 'q-panel', 'session-writer')
    assert.equal(store.read('q-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('schema gates validate nested properties', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'q-schema', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setQuality('q-schema', {
      schema: { type: 'array', minItems: 1, items: { type: 'object', required: ['metric'], properties: { metric: { type: 'number' } } } },
    })
    const draft = store.beginWrite('session-sup', 'q-schema', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify([{ metric: 'x' }]))
    assert.throws(() => store.submitWrite('session-sup', 'q-schema', 'session-writer'), /must be number/u)
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify([{ metric: 1 }]))
    store.submitWrite('session-sup', 'q-schema', 'session-writer')
    assert.equal(store.read('q-schema').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('validateVersion reports gate errors without submitting', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'q-validate', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setQuality('q-validate', { requiredFields: ['metric'] })
    const draft = store.beginWrite('session-sup', 'q-validate', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), JSON.stringify([{ other: 1 }]))
    const result = store.validateVersion('q-validate', 'v1.1')
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /missing metric/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('maxBytes rejects an oversized catalog', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'q-bytes', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setQuality('q-bytes', { maxBytes: 4 })
    const draft = store.beginWrite('session-sup', 'q-bytes', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), '{"a":1}')
    assert.throws(() => store.submitWrite('session-sup', 'q-bytes', 'session-writer'), /maximum 4/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('datasetSize sums the dataset files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'size-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    const draft = store.beginWrite('session-sup', 'size-panel', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), '{"a":1}')
    store.submitWrite('session-sup', 'size-panel', 'session-writer')
    assert.ok(store.datasetSize('size-panel') > 0)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an auditor can request changes and the writer revises the same round', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-'))
  try {
    const store = new DataStore(path.join(root, 'data'))
    store.create({ name: 'cr-panel', owner: 'session-sup' })
    store.setPrefix('session-sup', 'test')
    store.setWriter('session-sup', 'session-writer')
    store.setAuditor('session-sup', 'session-aud')
    const draft = store.beginWrite('session-sup', 'cr-panel', 'session-writer')
    fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), '{"v":1}')
    store.submitWrite('session-sup', 'cr-panel', 'session-writer')
    store.auditWrite('session-sup', 'cr-panel', 'v1.1', 'request_changes', 'session-aud', { summary: 'add rows' })
    const requested = store.read('cr-panel')
    assert.equal(requested.status, 'changes_requested')
    const round = requested.versions.find(item => item.id === 'v1.1')
    assert.equal(round.status, 'changes_requested')
    assert.equal(round.audits.length, 1)
    const resumed = store.beginWrite('session-sup', 'cr-panel', 'session-writer')
    assert.equal(resumed, draft)
    fs.writeFileSync(path.join(resumed, 'dataset-catalog.json'), '{"v":2}')
    store.submitWrite('session-sup', 'cr-panel', 'session-writer')
    const pending = store.read('cr-panel')
    assert.equal(pending.status, 'pending_audit')
    assert.equal(pending.versions.find(item => item.id === 'v1.1').audits.length, 0)
    store.auditWrite('session-sup', 'cr-panel', 'v1.1', 'approve', 'session-aud')
    assert.equal(store.read('cr-panel').currentVersion, 'v1')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
