import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { RemoteData } from '../lib/remote-data.js'

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex') }

function gateway(files, { sha } = {}) {
  return async (url, init) => {
    const parsed = new URL(url)
    if (parsed.pathname.endsWith('/manifest')) {
      return {
        ok: true,
        json: async () => ({
          datasetName: 'demo',
          version: 'v1',
          files: Object.entries(files).map(([name, bytes]) => ({
            path: name,
            sha256: sha ?? sha256(bytes),
            size: bytes.length,
          })),
        }),
      }
    }
    if (parsed.pathname.endsWith('/files')) {
      const name = parsed.searchParams.get('path')
      const bytes = files[name]
      if (bytes === undefined) return { ok: false, status: 404 }
      return { ok: true, arrayBuffer: async () => bytes }
    }
    return { ok: false, status: 404 }
  }
}

test('remote data pull verifies sha256 and writes files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-data-'))
  try {
    const bytes = Buffer.from('{"rows":1}')
    const client = new RemoteData({ url: 'http://gateway.test', fetchImpl: gateway({ 'data.json': bytes }) })
    const result = await client.pull('demo', { dest: root })
    assert.equal(result.version, 'v1')
    assert.equal(fs.readFileSync(path.join(root, 'data.json'), 'utf8'), '{"rows":1}')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('remote data pull rejects a hash mismatch', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-data-bad-'))
  try {
    const bytes = Buffer.from('tampered')
    const client = new RemoteData({
      url: 'http://gateway.test',
      fetchImpl: gateway({ 'data.json': bytes }, { sha: '0'.repeat(64) }),
    })
    await assert.rejects(() => client.pull('demo', { dest: root }), /hash mismatch/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('remote data pull rejects a manifest path escape', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-remote-data-escape-'))
  try {
    const client = new RemoteData({ url: 'http://gateway.test', fetchImpl: async () => ({
      ok: true,
      json: async () => ({ datasetName: 'demo', version: 'v1', files: [{ path: '../escape.txt', sha256: 'x' }] }),
    }) })
    await assert.rejects(() => client.pull('demo', { dest: root }), /escapes the destination/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})


test('remote data sends the namespace header', async () => {
  let headers
  const client = new RemoteData({
    url: 'http://gateway.test',
    token: 'data-token',
    namespace: 'org-quant',
    fetchImpl: async (_url, init) => {
      headers = init.headers
      return { ok: true, json: async () => ({ datasetName: 'demo', version: 'v1', files: [] }) }
    },
  })
  await client.manifest('demo')
  assert.equal(headers.authorization, 'Bearer data-token')
  assert.equal(headers['x-collab-namespace'], 'org-quant')
})
