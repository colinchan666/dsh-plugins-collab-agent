import assert from 'node:assert/strict'
import test from 'node:test'

import { verifyNamespace } from '../src/namespace.js'

test('dns proof verifies TXT records', async () => {
  await verifyNamespace('example.com', {
    type: 'dns',
    host: '_collab.example.com',
    value: 'collab-verify=abc',
  }, {
    resolveTxt: async host => {
      assert.equal(host, '_collab.example.com')
      return [['collab-verify=abc']]
    },
  })
})

test('dns proof rejects a mismatch', async () => {
  await assert.rejects(
    verifyNamespace('example.com', { type: 'dns', value: 'collab-verify=abc' }, { resolveTxt: async () => [['other']] }),
    /dns proof mismatch/u,
  )
})

test('http proof verifies', async () => {
  await verifyNamespace('example.com', {
    type: 'http',
    url: 'https://example.com/.well-known/collab-verify.txt',
    value: 'abc',
  }, { fetchImpl: async () => new Response('abc\n') })
})

test('http proof rejects a mismatch', async () => {
  await assert.rejects(
    verifyNamespace('example.com', { type: 'http', value: 'abc' }, { fetchImpl: async () => new Response('other') }),
    /http proof mismatch/u,
  )
})
