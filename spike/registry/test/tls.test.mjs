import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import test from 'node:test'

import { createRegistryServer } from '../src/server.js'

async function waitFor(predicate, timeout = 2_000) {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value !== undefined && value !== false) return value
    if (Date.now() - started > timeout) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('WSS works through a TLS-terminating proxy', async t => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
  } catch {
    t.skip('openssl is not available')
    return
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-tls-'))
  const keyFile = path.join(dir, 'key.pem')
  const certFile = path.join(dir, 'cert.pem')
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyFile, '-out', certFile, '-days', '1', '-subj', '/CN=localhost',
    ], { stdio: 'ignore' })

    const { server } = createRegistryServer({ namespaceTokens: { 'org-quant': 'dev-quant' } })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const wsPort = server.address().port
    const base = `http://127.0.0.1:${wsPort}`

    const registration = await fetch(`${base}/v1/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId: 's1',
        namespace: 'org-quant',
        proof: { type: 'token', value: 'dev-quant' },
        card: { name: 'quant' },
      }),
    })
    const registered = await registration.json()

    const proxy = tls.createServer({
      key: fs.readFileSync(keyFile),
      cert: fs.readFileSync(certFile),
    }, socket => {
      const upstream = net.connect(wsPort, '127.0.0.1')
      socket.pipe(upstream)
      upstream.pipe(socket)
      socket.on('error', () => upstream.destroy())
      upstream.on('error', () => socket.destroy())
    })
    await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
    t.after(() => proxy.close())
    const tlsPort = proxy.address().port

    const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    t.after(() => {
      if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous
    })

    const socket = new WebSocket(`wss://127.0.0.1:${tlsPort}/v1/stream`)
    t.after(() => { try { socket.close() } catch { /* closed */ } })
    const messages = []
    socket.onmessage = event => { messages.push(JSON.parse(event.data)) }
    await new Promise((resolve, reject) => {
      socket.onopen = resolve
      socket.onerror = reject
    })
    socket.send(JSON.stringify({ type: 'hello', sessionId: 's1', token: registered.sessionToken }))
    const welcome = await waitFor(() => messages.find(message => message.type === 'welcome'))
    assert.equal(welcome.sessionId, 's1')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
