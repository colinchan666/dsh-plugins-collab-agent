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

test('the access policy enforces dataset owner, writer, auditor and offers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-access-'))
  try {
    const sharedRoot = path.join(root, 'shared')
    const dataStore = {
      read: name => name === 'panel' ? {
        datasetName: 'panel',
        owner: 'session-owner',
        currentVersion: 'v1',
        versions: [
          { id: 'v1', status: 'published' },
          { id: 'v2', status: 'draft' },
        ],
      } : undefined,
      supervisorConfig: () => ({ writerSessionId: 'session-writer', auditorSessionId: 'session-auditor' }),
    }
    const policy = (sessionId) => createAccessPolicy({
      sharedRoot, dataStore, relationships: { listForWorker: id => id === 'session-reader' ? [{ supervisor: 'session-owner', offer: true }] : [] }, sessionId, selfWorkdir: root, layoutWorkdir: root,
      tasks: { task: () => undefined, listForWorker: () => [] },
      requests: { listForRequester: () => [] },
      isSupervisorSession: () => false, isManagedWorker: () => false,
    })
    const v1 = path.join(sharedRoot, 'data', 'panel', 'versions', 'v1')
    const v2 = path.join(sharedRoot, 'data', 'panel', 'versions', 'v2')
    const metadata = path.join(sharedRoot, 'data', 'panel', 'data.json')
    // owner has full access
    assert.equal(policy('session-owner').dataAccessFor(v1, true), true)
    // writer writes only draft/pending versions, never metadata or published versions
    assert.equal(policy('session-writer').dataAccessFor(v2, true), true)
    assert.equal(policy('session-writer').dataAccessFor(v1, true), false)
    assert.equal(policy('session-writer').dataAccessFor(metadata, true), false)
    // writer and auditor read any version
    assert.equal(policy('session-writer').dataAccessFor(v2, false), true)
    assert.equal(policy('session-auditor').dataAccessFor(v2, false), true)
    // ordinary offer worker reads current only
    assert.equal(policy('session-reader').dataAccessFor(v1, false), true)
    assert.equal(policy('session-reader').dataAccessFor(v2, false), false)
    assert.equal(policy('session-reader').dataAccessFor(metadata, false), false)
    assert.equal(policy('session-reader').dataAccessFor(v1, true), false)
    // non-offer session cannot read
    assert.equal(policy('session-any').dataAccessFor(v1, false), false)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
