import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { DataStore } from '../../../dsh-collab/lib/data-store.js'
import { createDataClient } from '../../data-client/src/client.js'
import { createDataGateway } from '../src/server.js'

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

function publishFixture(root) {
  const store = new DataStore(path.join(root, 'data'))
  store.create({ name: 'remote-panel', owner: 'session-sup' })
  store.setPrefix('session-sup', 'test')
  store.setWriter('session-sup', 'session-writer')
  const draft = store.beginWrite('session-sup', 'remote-panel', 'session-writer')
  fs.writeFileSync(path.join(draft, 'dataset-catalog.json'), '{"rows":1}')
  fs.writeFileSync(path.join(draft, 'panel.csv'), 'a,b\n1,2\n')
  store.submitWrite('session-sup', 'remote-panel', 'session-writer')
  return store
}

test('the data client pulls a manifest and verifies hashes', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-data-'))
  try {
    const store = publishFixture(root)
    const gateway = createDataGateway({ dataStore: store })
    const base = await listen(gateway.server)
    t.after(() => gateway.server.close())

    const client = createDataClient({ gatewayUrl: base })
    const manifest = await client.manifest('remote-panel')
    assert.equal(manifest.version, 'v1')
    assert.ok(manifest.files.some(file => file.path === 'dataset-catalog.json'))

    const dest = path.join(root, 'pulled')
    const pulled = await client.pull('remote-panel', { dest })
    assert.equal(pulled.files.length, manifest.files.length)
    assert.equal(fs.readFileSync(path.join(dest, 'dataset-catalog.json'), 'utf8'), '{"rows":1}')
    assert.equal(fs.readFileSync(path.join(dest, 'panel.csv'), 'utf8'), 'a,b\n1,2\n')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the data client rejects a tampered blob', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-data-'))
  try {
    const store = publishFixture(root)
    const gateway = createDataGateway({ dataStore: store })
    const base = await listen(gateway.server)
    t.after(() => gateway.server.close())

    const client = createDataClient({ gatewayUrl: base })
    const manifest = await client.manifest('remote-panel')
    fs.writeFileSync(path.join(manifest.path, 'panel.csv'), 'tampered')

    // Keep the trusted manifest from before the tamper so the client sees the
    // original hash while the gateway serves changed bytes.
    const fetchImpl = async (url, options) => {
      const response = await fetch(url, options)
      if (String(url).includes('/manifest')) {
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return response
    }
    const tamperedClient = createDataClient({ gatewayUrl: base, fetchImpl })
    await assert.rejects(
      tamperedClient.pull('remote-panel', { dest: path.join(root, 'pulled') }),
      /hash mismatch/u,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the gateway rejects unknown datasets and paths', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-data-'))
  try {
    const store = publishFixture(root)
    const gateway = createDataGateway({ dataStore: store })
    const base = await listen(gateway.server)
    t.after(() => gateway.server.close())

    const missing = await fetch(`${base}/v1/datasets/missing/manifest`)
    assert.equal(missing.status, 404)

    const traversal = await fetch(`${base}/v1/datasets/remote-panel/files?version=v1&path=${encodeURIComponent('../data.json')}`)
    assert.equal(traversal.status, 404)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})


test('the gateway requires a token and honors a dataset ACL', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-data-'))
  try {
    const store = publishFixture(root)
    const gateway = createDataGateway({
      dataStore: store,
      token: 'data-secret',
      authorize: ({ datasetName }) => datasetName === 'remote-panel',
    })
    const base = await listen(gateway.server)
    t.after(() => gateway.server.close())

    const denied = await fetch(`${base}/v1/datasets/remote-panel/manifest`)
    assert.equal(denied.status, 401)

    const allowed = await fetch(`${base}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer data-secret' },
    })
    assert.equal(allowed.status, 200)
    assert.equal((await allowed.json()).version, 'v1')

    const client = createDataClient({ gatewayUrl: base, token: 'data-secret' })
    assert.equal((await client.manifest('remote-panel')).version, 'v1')

    const forbidden = createDataGateway({
      dataStore: store,
      token: 'data-secret',
      authorize: () => false,
    })
    const forbiddenBase = await listen(forbidden.server)
    t.after(() => forbidden.server.close())
    const blocked = await fetch(`${forbiddenBase}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer data-secret' },
    })
    assert.equal(blocked.status, 403)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('namespace tokens bind a token to one namespace', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-data-'))
  try {
    const store = publishFixture(root)
    const gateway = createDataGateway({
      dataStore: store,
      namespaceTokens: { 'org-quant': 'quant-token', 'org-other': 'other-token' },
      authorize: ({ namespace, datasetName }) => namespace === 'org-quant' && datasetName === 'remote-panel',
    })
    const base = await listen(gateway.server)
    t.after(() => gateway.server.close())

    const missingNamespace = await fetch(`${base}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer quant-token' },
    })
    assert.equal(missingNamespace.status, 401)

    const wrongToken = await fetch(`${base}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer other-token', 'x-collab-namespace': 'org-quant' },
    })
    assert.equal(wrongToken.status, 401)

    const allowed = await fetch(`${base}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer quant-token', 'x-collab-namespace': 'org-quant' },
    })
    assert.equal(allowed.status, 200)

    const forbidden = await fetch(`${base}/v1/datasets/remote-panel/manifest`, {
      headers: { authorization: 'Bearer other-token', 'x-collab-namespace': 'org-other' },
    })
    assert.equal(forbidden.status, 403)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
