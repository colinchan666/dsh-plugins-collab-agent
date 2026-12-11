import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { TaskStore } from '../lib/tasks.js'

const WORKER = 'session-11111111-1111-4111-8111-111111111111'

test('a remote task becomes a local assigned subtask and closes on completion', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-task-'))
  try {
    const store = new TaskStore(path.join(root, 'tasks.json'))
    const { task, subtask } = store.createRemoteSubtask({
      worker: WORKER,
      remoteTaskId: 'remote-1',
      title: 'Remote demo',
      instruction: 'do work',
    })
    assert.equal(task.remote, true)
    assert.equal(task.status, 'open')
    assert.equal(subtask.status, 'assigned')
    assert.equal(subtask.worker, WORKER)
    assert.equal(subtask.remoteTaskId, 'remote-1')

    store.accept(subtask.id, WORKER)
    const completed = store.complete(subtask.id, WORKER, { summary: 'done' })
    assert.equal(completed.status, 'done')
    assert.equal(completed.remoteTaskId, 'remote-1')
    assert.equal(store.getTask(task.id).status, 'closed')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
