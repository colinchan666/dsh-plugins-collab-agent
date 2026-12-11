import http from 'node:http'
import crypto from 'node:crypto'
import { RegistryStore } from './store.js'
import { httpError, verifyNamespace } from './namespace.js'
import { createOidcVerifier } from './oidc.js'
import { attachStream } from './stream.js'
import { openDatabase } from './db.js'
import { LocalBus, ReplicaPresence } from './presence.js'
import { MemoryQueue } from './queue.js'
import { createTaskStore } from './task-store.js'

const MAX_BODY = 1_000_000
const MAX_TASK_BYTES = 64 * 1024

export function createRegistryServer({
  now = () => Date.now(),
  leaseSeconds,
  staleMultiplier,
  registryToken,
  namespaceTokens = {},
  fetchImpl = fetch,
  oidc,
  resolveTxt,
  dbFile,
  store: injectedStore,
  bus: injectedBus,
  queue: injectedQueue,
  ownerTtlSeconds,
  taskStore: injectedTaskStore,
  taskTtlMs = 24 * 60 * 60 * 1000,
} = {}) {
  const db = dbFile === undefined || injectedStore !== undefined ? undefined : openDatabase(dbFile)
  const store = injectedStore ?? new RegistryStore({ now, leaseSeconds, staleMultiplier, db })
  const bus = injectedBus ?? new LocalBus()
  const presence = new ReplicaPresence({ bus, ownerTtlSeconds })
  const ready = presence.start()
  const oidcVerifier = oidc === undefined
    ? undefined
    : createOidcVerifier({ ...oidc, fetchImpl: oidc.fetchImpl ?? fetchImpl })
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (request.method === 'GET' && url.pathname === '/health') {
        return send(response, 200, { ok: true })
      }
      if (request.method === 'GET' && url.pathname === '/.well-known/agents') {
        return send(response, 200, { agents: (await store.list()).map(item => item.card) })
      }
      if (request.method === 'GET' && url.pathname === '/v1/sessions') {
        return send(response, 200, {
          sessions: await store.list({
            skill: url.searchParams.get('skill') ?? undefined,
            label: url.searchParams.get('label') ?? undefined,
          }),
        })
      }
      if (request.method === 'GET' && url.pathname === '/v1/admin/overview') {
        requireRegistryToken(request, registryToken)
        return send(response, 200, {
          sessions: await store.list(),
          tasks: await taskStore.list(50),
        })
      }
      if (request.method === 'GET' && url.pathname === '/admin') {
        const html = adminHtml()
        response.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': Buffer.byteLength(html),
        })
        response.end(html)
        return
      }
      if (request.method === 'POST' && url.pathname === '/v1/sessions') {
        requireRegistryToken(request, registryToken)
        const body = await readJson(request)
        const card = body.card
        if (card === null || typeof card !== 'object' || typeof card.name !== 'string' || card.name.length === 0) {
          throw httpError(400, 'INVALID_CARD', 'card.name is required')
        }
        const namespace = String(body.namespace ?? card.extensions?.org ?? '')
        await verifyNamespace(namespace, body.proof, { namespaceTokens, fetchImpl, oidcVerifier, resolveTxt })
        if (typeof body.cardUrl === 'string' && body.cardUrl.length > 0) {
          await verifyCard(body.cardUrl, card, fetchImpl)
        }
        const result = await store.register({
          sessionId: typeof body.sessionId === 'string' && body.sessionId.length > 0 ? body.sessionId : crypto.randomUUID(),
          namespace,
          card,
          leaseSeconds: body.leaseSeconds,
          replace: body.replace === true,
        })
        return send(response, 201, {
          sessionId: result.session.sessionId,
          sessionToken: result.token,
          epoch: result.epoch,
          retryAfter: result.session.leaseSeconds,
        }, { 'Retry-After': String(result.session.leaseSeconds) })
      }
      const nextTaskMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/tasks\/next$/)
      if (nextTaskMatch !== null && request.method === 'GET') {
        requireRegistryToken(request, registryToken)
        const sessionId = decodeURIComponent(nextTaskMatch[1])
        if ((await store.authenticate(sessionId, bearerToken(request) ?? '')) === undefined) {
          throw httpError(401, 'INVALID_SESSION_TOKEN', 'invalid session token')
        }
        const task = await queue.dequeue(sessionId)
        if (task === undefined) return send(response, 204, {}, { 'Retry-After': '5' })
        return send(response, 200, { task })
      }
      const taskMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/tasks$/)
      if (taskMatch !== null && request.method === 'POST') {
        requireRegistryToken(request, registryToken)
        const sessionId = decodeURIComponent(taskMatch[1])
        const body = await readJson(request)
        if (Buffer.byteLength(JSON.stringify(body.task ?? {}), 'utf8') > MAX_TASK_BYTES) {
          throw httpError(413, 'TASK_TOO_LARGE', `task payload exceeds ${MAX_TASK_BYTES} bytes`)
        }
        const task = { ...(body.task ?? {}), taskId: body.task?.taskId ?? crypto.randomUUID() }
        await taskStore.setTask(task.taskId, sessionId)
        if (await hub.dispatch(sessionId, task)) {
          return send(response, 202, { taskId: task.taskId, queued: false })
        }
        await queue.enqueue(sessionId, task)
        return send(response, 202, { taskId: task.taskId, queued: true })
      }
      const taskResultMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)\/result$/)
      if (taskResultMatch !== null && request.method === 'POST') {
        const taskId = decodeURIComponent(taskResultMatch[1])
        const sessionId = await taskStore.getTaskOwner(taskId)
        if (sessionId === undefined) throw httpError(404, 'TASK_NOT_FOUND', `unknown task: ${taskId}`)
        if ((await store.authenticate(sessionId, bearerToken(request) ?? '')) === undefined) {
          throw httpError(401, 'INVALID_SESSION_TOKEN', 'invalid session token')
        }
        const body = await readJson(request)
        await taskStore.setResult(taskId, { ok: body.ok === true, at: Date.now() })
        return send(response, 200, { ok: true })
      }
      const resultMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)$/)
      if (resultMatch !== null && request.method === 'GET') {
        requireRegistryToken(request, registryToken)
        const taskId = decodeURIComponent(resultMatch[1])
        const result = await taskStore.getResult(taskId)
        if (result === undefined) throw httpError(404, 'TASK_NOT_FOUND', `unknown task: ${taskId}`)
        return send(response, 200, { taskId, result })
      }
      const match = url.pathname.match(/^\/v1\/sessions\/([^/]+)(\/heartbeat)?$/)
      if (match !== null) {
        requireRegistryToken(request, registryToken)
        const sessionId = decodeURIComponent(match[1])
        if (request.method === 'POST' && match[2] === '/heartbeat') {
          const result = await store.heartbeat(sessionId, bearerToken(request) ?? '')
          if (result === undefined) throw httpError(404, 'SESSION_NOT_FOUND', `unknown session: ${sessionId}`)
          return send(response, 202, {
            sessionId,
            lastHeartbeat: result.session.lastHeartbeat,
            retryAfter: result.retryAfter,
          }, { 'Retry-After': String(result.retryAfter) })
        }
        if (request.method === 'DELETE') {
          if (!(await store.remove(sessionId, bearerToken(request) ?? ''))) {
            throw httpError(404, 'SESSION_NOT_FOUND', `unknown session: ${sessionId}`)
          }
          return send(response, 200, { ok: true })
        }
      }
      throw httpError(404, 'NOT_FOUND', `unknown route: ${request.method} ${url.pathname}`)
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500
      send(response, status, { error: { code: error.code ?? 'INTERNAL', message: error.message } })
    }
  })
  const taskStore = createTaskStore({
    taskStore: injectedTaskStore,
    db: db ?? store.db,
    pool: store.pool,
  })
  const queue = injectedQueue ?? new MemoryQueue()
  const hub = attachStream(server, { store, results: taskStore, queue, presence })
  const sweeper = setInterval(() => { void store.sweep(); void taskStore.sweep(taskTtlMs) }, 10_000)
  sweeper.unref?.()
  server.on('close', () => {
    clearInterval(sweeper)
    presence.stop()
    if (db !== undefined) db.close()
  })
  return { server, store, hub, results: taskStore, taskStore, db, ready }
}

function send(response, status, body, headers = {}) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  })
  response.end(payload)
}

function bearerToken(request) {
  const header = request.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined
  return header.slice('Bearer '.length)
}

function requireRegistryToken(request, expected) {
  if (expected === undefined || expected === '') return
  if (request.headers['x-registry-token'] !== expected) {
    throw httpError(401, 'UNAUTHORIZED', 'registry token is required')
  }
}

async function readJson(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY) throw httpError(413, 'BODY_TOO_LARGE', 'request body is too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw httpError(400, 'INVALID_JSON', 'request body must be JSON')
  }
}

async function verifyCard(cardUrl, card, fetchImpl) {
  let fetched
  try {
    const response = await fetchImpl(cardUrl, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    fetched = await response.json()
  } catch (error) {
    throw httpError(422, 'CARD_UNREACHABLE', `could not fetch card at ${cardUrl}: ${error.message}`)
  }
  if (fetched === null || typeof fetched !== 'object' || fetched.name !== card.name) {
    throw httpError(422, 'CARD_MISMATCH', 'fetched card does not match the registered card')
  }
}


function adminHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Collab Registry</title>
<style>
body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, sans-serif; margin: 2rem; max-width: 70rem; color: #111; }
h1 { font-size: 1.4rem; }
label { display: inline-flex; gap: .5rem; align-items: center; margin-right: 1rem; }
input { padding: .35rem .5rem; }
button { padding: .4rem .8rem; }
table { border-collapse: collapse; width: 100%; margin-top: 1rem; }
th, td { border-bottom: 1px solid #ddd; padding: .4rem .5rem; text-align: left; vertical-align: top; }
th { background: #f6f6f6; }
code { font-size: 12px; }
#status { color: #666; min-height: 1.5em; }
</style>
</head>
<body>
<h1>Collab Registry</h1>
<p>Read-only overview of registered sessions and recent tasks. The registry token is sent as <code>x-registry-token</code>.</p>
<div>
<label>Token <input id="token" type="password" autocomplete="off" placeholder="registry token"></label>
<button id="refresh">Refresh</button>
</div>
<div id="status"></div>
<h2>Sessions</h2>
<table><thead><tr><th>Session</th><th>Namespace</th><th>Preset</th><th>Last heartbeat</th></tr></thead><tbody id="sessions"></tbody></table>
<h2>Tasks</h2>
<table><thead><tr><th>Task</th><th>Target</th><th>Status</th><th>Created</th></tr></thead><tbody id="tasks"></tbody></table>
<script>
const $ = id => document.getElementById(id)
const cell = (text) => { const td = document.createElement('td'); td.textContent = text ?? ''; return td }
function row(values) { const tr = document.createElement('tr'); for (const value of values) tr.append(cell(value)); return tr }
async function refresh() {
  const token = $('token').value.trim()
  $('status').textContent = 'Loading...'
  try {
    const response = await fetch('/v1/admin/overview', { headers: token ? { 'x-registry-token': token } : {} })
    if (response.status === 401) { $('status').textContent = 'Registry token is required.'; return }
    if (!response.ok) { $('status').textContent = 'Request failed: HTTP ' + response.status; return }
    const data = await response.json()
    $('sessions').replaceChildren(...data.sessions.map(session => row([
      session.sessionId,
      session.namespace,
      session.card?.extensions?.preset ?? '',
      new Date(session.lastHeartbeat).toLocaleString(),
    ])))
    $('tasks').replaceChildren(...data.tasks.map(task => row([
      task.taskId,
      task.sessionId,
      task.status,
      new Date(task.createdAt).toLocaleString(),
    ])))
    $('status').textContent = data.sessions.length + ' session(s), ' + data.tasks.length + ' recent task(s)'
  } catch (error) {
    $('status').textContent = 'Request failed: ' + error.message
  }
}
$('refresh').addEventListener('click', refresh)
refresh()
</script>
</body>
</html>`
}
