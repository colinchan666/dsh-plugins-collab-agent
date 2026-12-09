import assert from 'node:assert/strict'
import test from 'node:test'

import { inspectSandboxRoots } from '../lib/sandbox-health.js'

test('inspectSandboxRoots reports dead roots without pruning by default', () => {
  const delivery = new Map([['s1', new Set(['/alive/w', '/dead/w'])]])
  const reads = new Map([['s1', new Set(['/alive/r', '/dead/r'])]])
  const exists = value => value.startsWith('/alive')

  const issues = inspectSandboxRoots({ tables: [delivery, reads], exists })
  assert.deepEqual(
    issues.map(item => item.root).sort(),
    ['/dead/r', '/dead/w'],
  )
  assert.equal(delivery.get('s1').has('/dead/w'), true)
  assert.equal(reads.get('s1').has('/dead/r'), true)
})

test('inspectSandboxRoots prunes dead roots and empty sessions', () => {
  const delivery = new Map([['s1', new Set(['/dead/w'])]])
  const reads = new Map([['s1', new Set(['/dead/w', '/alive/r'])]])
  const exists = value => value.startsWith('/alive')

  const issues = inspectSandboxRoots({ tables: [delivery, reads], exists, prune: true })
  assert.equal(issues.length, 1)
  assert.equal(issues[0].root, '/dead/w')
  assert.equal(delivery.has('s1'), false)
  assert.deepEqual([...reads.get('s1')], ['/alive/r'])
})

test('inspectSandboxRoots deduplicates roots present in both tables', () => {
  const delivery = new Map([['s1', new Set(['/dead'])]])
  const reads = new Map([['s1', new Set(['/dead'])]])
  const issues = inspectSandboxRoots({ tables: [delivery, reads], exists: () => false })
  assert.equal(issues.length, 1)
})
