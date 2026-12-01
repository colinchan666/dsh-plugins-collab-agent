import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import test from 'node:test'
import { TaskStore } from '../lib/tasks.js'
import { RelationshipStore } from '../lib/relationships.js'

const SUP = 'session-11111111-1111-4111-8111-111111111111'
const WORKER = 'session-22222222-2222-4222-8222-222222222222'
const AUDITOR = 'session-33333333-3333-4333-8333-333333333333'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-audit-role-'))
  return { root, tasks: new TaskStore(path.join(root, 'tasks.json')), relationships: new RelationshipStore(path.join(root, 'relationships.json')) }
}

test('relationships default to the worker role and allow an auditor role', () => {
  const { root, relationships } = fixture()
  try {
    const worker = relationships.upsert({ supervisor: SUP, worker: WORKER, offer: true })
    assert.equal(worker.role, 'worker')
    const auditor = relationships.upsert({ supervisor: SUP, worker: AUDITOR, offer: true, role: 'auditor' })
    assert.equal(auditor.role, 'auditor')
    assert.equal(relationships.hasOffer(AUDITOR), false)
    assert.equal(relationships.hasAuditOffer(AUDITOR), true)
    relationships.upsert({ supervisor: SUP, worker: AUDITOR, offer: true })
    assert.equal(relationships.get(SUP, AUDITOR).role, 'auditor')
    assert.throws(() => relationships.upsert({ supervisor: SUP, worker: WORKER, role: 'other' }), /role/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('audit subtasks require completed execute targets in the same task', () => {
  const { root, tasks } = fixture()
  try {
    const task = tasks.createTask({ supervisor: SUP, title: 'audit test' })
    const execute = tasks.createSubtask({ supervisor: SUP, taskId: task.id, title: 'produce', instruction: 'produce artifacts' })
    assert.equal(execute.kind, 'execute')
    assert.throws(() => tasks.createSubtask({ supervisor: SUP, taskId: task.id, title: 'bad audit', instruction: 'audit', kind: 'audit' }), /auditOf/u)
    const audit = tasks.createSubtask({ supervisor: SUP, taskId: task.id, title: 'audit', instruction: 'read artifacts', kind: 'audit', auditOf: [execute.id] })
    assert.equal(audit.kind, 'audit')
    assert.deepEqual(audit.auditOf, [execute.id])
    assert.throws(() => tasks.createSubtask({ supervisor: SUP, taskId: task.id, title: 'nested', instruction: 'x', kind: 'audit', auditOf: [audit.id] }), /not an execute/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
