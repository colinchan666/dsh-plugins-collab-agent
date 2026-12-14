import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import { MemoryQueue, RedisQueue } from '../src/queue.js'

test('memory queue is FIFO', async () => {
  const queue = new MemoryQueue()
  await queue.enqueue('s1', { taskId: 't1' })
  await queue.enqueue('s1', { taskId: 't2' })
  assert.equal(await queue.size('s1'), 2)
  assert.equal((await queue.dequeue('s1')).taskId, 't1')
  assert.equal((await queue.dequeue('s1')).taskId, 't2')
  assert.equal(await queue.dequeue('s1'), undefined)
})

test('redis queue is FIFO', { skip: process.env.COLLAB_REDIS_URL === undefined ? 'COLLAB_REDIS_URL is not set' : false }, async t => {
  const queue = await RedisQueue.connect({
    url: process.env.COLLAB_REDIS_URL,
    prefix: `collab:test:${crypto.randomUUID()}`,
  })
  t.after(() => queue.close())
  await queue.enqueue('s1', { taskId: 't1' })
  await queue.enqueue('s1', { taskId: 't2' })
  assert.equal(await queue.size('s1'), 2)
  assert.equal((await queue.dequeue('s1')).taskId, 't1')
  const drained = await queue.drain('s1')
  assert.equal(drained.length, 1)
  assert.equal(drained[0].taskId, 't2')
  assert.equal(await queue.size('s1'), 0)
})
