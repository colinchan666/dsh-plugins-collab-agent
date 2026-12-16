import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createAccessPolicy } from '../lib/access-policy.js'

test('the access policy recognizes supervisor delivery reads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-access-'))
  try {
    const sharedRoot = path.join(root, 'shared')
    const artifact = path.join(sharedRoot, 'task-a', 'artifacts', 'result.txt')
    fs.mkdirSync(path.dirname(artifact), { recursive: true })
    fs.writeFileSync(artifact, 'x')
    const task = { id: 'task-a', status: 'open', supervisor: 'session-s', requestId: 'request-a' }
    const tasks = {
      task: id => id === 'task-a' ? task : undefined,
      listForWorker: id => id === 'session-w' ? [{ taskId: 'task-a', supervisor: 'session-s' }] : [],
    }
    const requests = {
      listForRequester: id => id === 'session-r'
        ? [{ id: 'request-a', taskId: 'task-a', status: 'delivered', delivery: { deliveryId: 'd' } }]
        : [],
    }
    const supervisor = createAccessPolicy({
      sharedRoot, sessionId: 'session-s', selfWorkdir: root, layoutWorkdir: root,
      tasks, requests, isSupervisorSession: id => id === 'session-s', isManagedWorker: () => false,
    })
    assert.equal(supervisor.deliveryAccessFor(artifact, false), true)
    assert.equal(supervisor.deliveryAccessFor(artifact, true), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the access policy scopes writer content, auditor audit files and archive reads', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-access-'))
  try {
    const sharedRoot = path.join(root, 'shared')
    const dataStore = {
      read: name => name === 'panel' ? {
        datasetName: 'panel',
        owner: 'session-owner',
        currentVersion: 'v1',
        activeRound: 'v1.2',
        sharedWith: ['session-other-supervisor'],
        versions: [
          { id: 'v1', kind: 'major', major: 'v1', status: 'published' },
          { id: 'v1.1', kind: 'round', major: 'v1', round: 1, status: 'draft' },
          { id: 'v1.2', kind: 'round', major: 'v1', round: 2, status: 'pending_audit' },
          { id: 'v1.3', kind: 'round', major: 'v1', round: 3, status: 'changes_requested' },
        ],
      } : undefined,
      supervisorConfig: () => ({ writerSessionId: 'session-writer', auditorSessionId: 'session-auditor' }),
    }
    const policy = (sessionId) => createAccessPolicy({
      sharedRoot, dataStore, relationships: { listForWorker: id => id === 'session-reader' ? [{ supervisor: 'session-owner', offer: true }] : (id === 'session-shared-reader' ? [{ supervisor: 'session-other-supervisor', offer: true }] : []) }, sessionId, selfWorkdir: root, layoutWorkdir: root,
      tasks: { task: () => undefined, listForWorker: () => [] },
      requests: { listForRequester: () => [] },
      isSupervisorSession: () => false, isManagedWorker: () => false,
    })
    const base = path.join(sharedRoot, 'data', 'panel')
    const v1 = path.join(base, 'versions', 'v1')
    const draft = path.join(base, 'versions', 'v1.1')
    const pending = path.join(base, 'versions', 'v1.2')
    const changes = path.join(base, 'versions', 'v1.3')
    const draftAudit = path.join(draft, 'audit', 'session-auditor', 'report.md')
    const pendingAudit = path.join(pending, 'audit', 'session-auditor', 'report.md')
    const archive = path.join(base, 'archive', 'v1', 'v1.1')
    const metadata = path.join(base, 'data.json')
    // owner has full access
    assert.equal(policy('session-owner').dataAccessFor(v1, true), true)
    // writer owns draft round content only
    assert.equal(policy('session-writer').dataAccessFor(draft, true), true)
    assert.equal(policy('session-writer').dataAccessFor(path.join(draft, 'dataset-catalog.json'), true), true)
    assert.equal(policy('session-writer').dataAccessFor(changes, true), true)
    assert.equal(policy('session-auditor').dataAccessFor(changes, true), false)
    assert.equal(policy('session-writer').dataAccessFor(v1, true), false)
    assert.equal(policy('session-writer').dataAccessFor(pending, true), false)
    assert.equal(policy('session-writer').dataAccessFor(draftAudit, true), false)
    assert.equal(policy('session-writer').dataAccessFor(metadata, true), false)
    // auditor owns the pending round audit directory only
    assert.equal(policy('session-auditor').dataAccessFor(pendingAudit, true), true)
    assert.equal(policy('session-auditor').dataAccessFor(path.join(path.dirname(path.dirname(pendingAudit)), 'other', 'report.md'), true), false)
    assert.equal(policy('session-auditor').dataAccessFor(pending, true), false)
    assert.equal(policy('session-auditor').dataAccessFor(draftAudit, true), false)
    assert.equal(policy('session-auditor').dataAccessFor(metadata, true), false)
    // writer and auditor read rounds and archive
    assert.equal(policy('session-writer').dataAccessFor(pending, false), true)
    assert.equal(policy('session-auditor').dataAccessFor(draft, false), true)
    assert.equal(policy('session-writer').dataAccessFor(archive, false), true)
    assert.equal(policy('session-auditor').dataAccessFor(archive, false), true)
    assert.equal(policy('session-writer').dataAccessFor(archive, true), false)
    // ordinary offer worker reads the current major only
    assert.equal(policy('session-reader').dataAccessFor(v1, false), true)
    assert.equal(policy('session-reader').dataAccessFor(pending, false), false)
    assert.equal(policy('session-reader').dataAccessFor(pendingAudit, false), false)
    assert.equal(policy('session-reader').dataAccessFor(archive, false), false)
    assert.equal(policy('session-reader').dataAccessFor(metadata, false), false)
    assert.equal(policy('session-reader').dataAccessFor(v1, true), false)
    // shared supervisor worker reads the current major only
    assert.equal(policy('session-shared-reader').dataAccessFor(v1, false), true)
    assert.equal(policy('session-shared-reader').dataAccessFor(pending, false), false)
    assert.equal(policy('session-shared-reader').dataAccessFor(archive, false), false)
    assert.equal(policy('session-shared-reader').dataAccessFor(v1, true), false)
    // non-offer session cannot read
    assert.equal(policy('session-any').dataAccessFor(v1, false), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('global shared assets are readable by supervisors, writers and auditors only', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-access-'))
  try {
    const sharedRoot = path.join(root, 'shared')
    for (const name of ['.spec', '.script', '.quarantine']) {
      fs.mkdirSync(path.join(sharedRoot, name), { recursive: true })
      fs.mkdirSync(path.join(sharedRoot, 'data', name), { recursive: true })
    }
    const dataStore = {
      read: () => undefined,
      supervisorConfig: () => ({ writerSessionId: 'session-writer', auditorSessionId: 'session-auditor' }),
      isWriterOrAuditor: id => id === 'session-writer' || id === 'session-auditor',
    }
    const policy = (sessionId, isSupervisor = false) => createAccessPolicy({
      sharedRoot, dataStore, relationships: {
        listForWorker: () => [],
        hasOffer: id => id === 'session-worker',
        hasAuditOffer: id => id === 'session-auditor-offer',
      }, sessionId,
      sharedDataPaths: ['.spec', '.script', '.quarantine', 'data/.spec', 'data/.script', 'data/.quarantine'],
      selfWorkdir: root, layoutWorkdir: root,
      tasks: { task: () => undefined, listForWorker: () => [] },
      requests: { listForRequester: () => [] },
      isSupervisorSession: () => isSupervisor, isManagedWorker: id => id === 'session-worker',
    })
    const spec = path.join(sharedRoot, '.spec', 'spec.json')
    const script = path.join(sharedRoot, '.script', 'run.py')
    const quarantine = path.join(sharedRoot, '.quarantine', 'row.json')
    assert.equal(policy('session-writer').sharedAccessDenied([spec, script], false), undefined)
    assert.equal(policy('session-writer').sharedAccessDenied([quarantine], false), undefined)
    assert.equal(policy('session-auditor').sharedAccessDenied([quarantine], false), undefined)
    assert.equal(policy('session-supervisor', true).sharedAccessDenied([spec], false), undefined)
    // any offer relationship (worker or auditor) reads the configured specs and scripts
    assert.equal(policy('session-worker').sharedAccessDenied([spec, script], false), undefined)
    assert.equal(policy('session-auditor-offer').sharedAccessDenied([spec], false), undefined)
    assert.equal(policy('session-worker').sharedAccessDenied([spec], true)?.path, spec)
    assert.equal(policy('session-auditor-offer').sharedAccessDenied([script], true)?.path, script)
    // read-only: writes are always denied
    assert.equal(policy('session-writer').sharedAccessDenied([spec], true)?.path, spec)
    assert.equal(policy('session-auditor').sharedAccessDenied([quarantine], true)?.path, quarantine)
    // unrelated sessions keep no access
    assert.equal(policy('session-other').sharedAccessDenied([spec], false)?.path, spec)
    // the co-located data/.spec form is accepted too
    const dataSpec = path.join(sharedRoot, 'data', '.spec', 'spec.json')
    assert.equal(policy('session-writer').sharedAccessDenied([dataSpec], false), undefined)
    assert.equal(policy('session-writer').sharedAccessDenied([dataSpec], true)?.path, dataSpec)
    assert.equal(policy('session-other').sharedAccessDenied([dataSpec], false)?.path, dataSpec)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('a managed worker may write to the null device', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-null-'))
  try {
    const policy = createAccessPolicy({
      sharedRoot: path.join(root, 'shared'), sessionId: 'session-w', selfWorkdir: root, layoutWorkdir: root,
      tasks: { task: () => undefined, listForWorker: () => [] },
      requests: { listForRequester: () => [] },
      isSupervisorSession: () => false, isManagedWorker: () => true,
    })
    assert.equal(policy.managedWriteAllowed('/dev/null'), true)
    assert.equal(policy.managedWriteAllowed('/dev/stdout'), true)
    assert.equal(policy.managedWriteAllowed(path.join(path.dirname(root), 'outside.txt')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
