import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
const supervisor = patch.slice(patch.indexOf('id: supervisor'))

test('the supervisor preset exposes read-only workspace tools only', () => {
  assert.match(supervisor, /id: tool-fs\s+name: '@deepseek-ai\/dsh-tool-fs'/u)
  assert.match(supervisor, /id: tool-fs-search\s+name: '@deepseek-ai\/dsh-tool-fs-search'/u)
  assert.match(supervisor, /read: true/u)
  assert.match(supervisor, /write: false/u)
  assert.match(supervisor, /edit: false/u)
  assert.match(supervisor, /applyPatch: false/u)
})
