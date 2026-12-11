import assert from 'node:assert/strict'
import test from 'node:test'

import { RemoteStream } from '../lib/remote-stream.js'

class FakeWebSocket {
  static instances = []
  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.sent = []
    FakeWebSocket.instances.push(this)
  }
  addEventListener(type, listener) {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }
  emit(type, event = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
  send(text) {
    this.sent.push(JSON.parse(text))
  }
  close() {
    this.emit('close', {})
  }
}

test('remote stream sends hello, reports readiness, and receives tasks', async () => {
  FakeWebSocket.instances = []
  const tasks = []
  const cancelled = []
  const results = []
  const statuses = []
  const stream = new RemoteStream({
    url: 'ws://registry.test/v1/stream',
    sessionId: 'session-1',
    token: 'token-1',
    WebSocketImpl: FakeWebSocket,
    onTask: task => { tasks.push(task) },
    onCancel: taskId => { cancelled.push(taskId) },
    onResult: message => { results.push(message) },
    onStatus: status => { statuses.push(status) },
  })
  stream.start()
  const socket = FakeWebSocket.instances[0]
  assert.ok(socket)
  socket.emit('open')
  assert.deepEqual(socket.sent[0], { type: 'hello', sessionId: 'session-1', token: 'token-1' })

  socket.emit('message', { data: JSON.stringify({ type: 'welcome', sessionId: 'session-1' }) })
  assert.deepEqual(statuses, ['ready'])

  socket.emit('message', { data: JSON.stringify({ type: 'task.assign', task: { taskId: 'task-1' } }) })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(tasks, [{ taskId: 'task-1' }])

  socket.emit('message', { data: JSON.stringify({ type: 'task.cancel', taskId: 'task-1' }) })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(cancelled, ['task-1'])

  socket.emit('message', { data: JSON.stringify({ type: 'task.result', taskId: 'task-1', result: { ok: true } }) })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(results, [{ type: 'task.result', taskId: 'task-1', result: { ok: true } }])

  assert.equal(stream.sendResult('task-1', true), true)
  assert.deepEqual(socket.sent.at(-1), { type: 'task.result', taskId: 'task-1', ok: true })
  stream.close()
})

test('remote stream reconnects with a fresh hello after a close', async () => {
  FakeWebSocket.instances = []
  const stream = new RemoteStream({
    url: 'ws://registry.test/v1/stream',
    sessionId: 'session-2',
    token: 'token-2',
    WebSocketImpl: FakeWebSocket,
    reconnectBaseMs: 5,
  })
  stream.start()
  const first = FakeWebSocket.instances[0]
  first.emit('open')
  first.emit('message', { data: JSON.stringify({ type: 'welcome', sessionId: 'session-2' }) })
  first.emit('close')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(FakeWebSocket.instances.length, 2)
  const second = FakeWebSocket.instances[1]
  second.emit('open')
  assert.deepEqual(second.sent[0], { type: 'hello', sessionId: 'session-2', token: 'token-2' })
  stream.close()
})

test('remote stream close stops reconnection', async () => {
  FakeWebSocket.instances = []
  const stream = new RemoteStream({
    url: 'ws://registry.test/v1/stream',
    sessionId: 'session-3',
    token: 'token-3',
    WebSocketImpl: FakeWebSocket,
    reconnectBaseMs: 5,
  })
  stream.start()
  const first = FakeWebSocket.instances[0]
  first.emit('open')
  stream.close()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(FakeWebSocket.instances.length, 1)
})
