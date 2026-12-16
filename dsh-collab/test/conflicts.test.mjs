import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPromptConflict } from '../lib/conflicts.js'

test('supervisor prompts that execute or write are blocked', () => {
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: 'run this bash script' }).allowed, false)
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: 'write the report' }).allowed, false)
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: '你不实现任何工作，只做分解、派发、验收、交付。不读、不写、不搜其他会话。' }).allowed, true)
})

test('negated write wording is not treated as a supervisor write instruction', () => {
  for (const prompt of [
    '凡涉及文件，一律给可打开的绝对路径链接，不只写文件名。',
    '只写文件名',
    '不要写文件，也不要修改文件。',
    'Do not write files. Never modify files.',
    'You may use read tools; you cannot write report files.',
  ]) {
    assert.equal(checkPromptConflict({ role: 'supervisor', prompt }).allowed, true, prompt)
  }
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: '写文件' }).allowed, false)
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: '请写报告文件' }).allowed, false)
})

test('auditor prompts that modify artifacts are blocked', () => {
  const result = checkPromptConflict({ role: 'auditor', prompt: 'modify artifacts and rerun the backtest' })
  assert.equal(result.allowed, false)
  assert.deepEqual(result.findings.map(item => item.code).sort(), ['AUDITOR_EXECUTION_FORBIDDEN', 'AUDITOR_WRITE_FORBIDDEN'])
})

test('read-only auditor prompts are allowed', () => {
  assert.equal(checkPromptConflict({ role: 'auditor', prompt: 'read artifacts and write an audit report in auditDir' }).allowed, true)
})

test('ordinary worker prompts are allowed', () => {
  assert.equal(checkPromptConflict({ role: 'worker', prompt: 'build the dataset and publish artifacts' }).allowed, true)
  assert.equal(checkPromptConflict({ role: 'worker', prompt: 'audit the pipeline and report findings to your own supervisor' }).allowed, true)
  assert.equal(checkPromptConflict({ role: 'worker', prompt: '供审计逐条对账。三份规范是只读输入：不修改自己的产物。' }).allowed, true)
  assert.equal(checkPromptConflict({ role: 'auditor', prompt: '审计清单包含执行时点、回测引擎缺陷和统计显著性。' }).allowed, true)
})

test('a worker is blocked only when asked to audit its own work', () => {
  assert.equal(checkPromptConflict({ role: 'worker', prompt: 'audit your own work' }).allowed, false)
})

import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { ConflictStore } from '../lib/conflicts.js'

test('conflicts persist and resolve only once', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-conflict-'))
  try {
    const store = new ConflictStore(path.join(root, 'conflicts.json'))
    const conflict = store.raise({ sessionId: 'session-1', supervisor: 'session-sup', role: 'auditor', preset: 'collab', prompt: 'modify artifacts', scope: 'runtime', code: 'AUDITOR_WRITE_FORBIDDEN', message: 'conflict' })
    assert.equal(store.list('pending').length, 1)
    assert.equal(store.resolve(conflict.id, 'approve', 'session-sup').status, 'approved')
    assert.throws(() => store.resolve(conflict.id, 'reject', 'session-other'), /unknown/u)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
