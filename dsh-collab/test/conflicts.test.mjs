import assert from 'node:assert/strict'
import test from 'node:test'
import { checkPromptConflict } from '../lib/conflicts.js'

test('supervisor prompts that execute or write are blocked', () => {
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: 'run this bash script' }).allowed, false)
  assert.equal(checkPromptConflict({ role: 'supervisor', prompt: 'write the report' }).allowed, false)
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
})
