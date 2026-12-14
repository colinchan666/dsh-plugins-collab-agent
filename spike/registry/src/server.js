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
import { createDatasetStore } from './dataset-store.js'
import { createAuditStore } from './audit-store.js'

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
  datasetStore: injectedDatasetStore,
  auditStore: injectedAuditStore,
  auditTtlMs = 30 * 24 * 60 * 60 * 1000,
  resultRetryMs = 10_000,
  maxResultNotifications = 5,
} = {}) {
  const db = dbFile === undefined || injectedStore !== undefined ? undefined : openDatabase(dbFile)
  const store = injectedStore ?? new RegistryStore({ now, leaseSeconds, staleMultiplier, db })
  const requireSession = async (request) => {
    const sessionId = request.headers['x-collab-session-id']
    if (typeof sessionId !== 'string' || sessionId.length === 0) {
      throw httpError(401, 'SESSION_REQUIRED', 'x-collab-session-id is required')
    }
    const session = await store.authenticate(sessionId, bearerToken(request) ?? '')
    if (session === undefined) throw httpError(401, 'INVALID_SESSION_TOKEN', 'invalid session token')
    return session
  }
  const metrics = {
    resultNotifyAttempts: 0,
    resultNotifyDelivered: 0,
    resultRetryAttempts: 0,
    resultAck: 0,
    resultLatencySum: 0,
    resultLatencyCount: 0,
    resultLatencyBuckets: [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000]
      .map(le => ({ le, count: 0 })),
    failureKinds: {},
    resultEvents: [],
  }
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
        const sessions = await store.list({
          skill: url.searchParams.get('skill') ?? undefined,
          label: url.searchParams.get('label') ?? undefined,
        })
        const active = await taskStore.activeCounts()
        return send(response, 200, {
          sessions: sessions.map(session => ({ ...session, activeTasks: active[session.sessionId] ?? 0 })),
        })
      }
      if (request.method === 'GET' && url.pathname === '/v1/admin/overview') {
        requireRegistryToken(request, registryToken)
        return send(response, 200, {
          sessions: await store.list(),
          tasks: await taskStore.list(50),
          datasets: await datasetStore.listAll(),
          audit: await auditStore.list({ limit: 50 }),
        })
      }
      if (request.method === 'GET' && url.pathname === '/v1/admin/metrics') {
        requireRegistryToken(request, registryToken)
        const { resultEvents, ...counters } = metrics
        const windowMs = Math.max(60_000, Number(url.searchParams.get('windowMs') ?? 3_600_000) || 3_600_000)
        const cutoff = Date.now() - windowMs
        const events = resultEvents.filter(event => event.at >= cutoff)
        const latencies = events.map(event => event.latency).sort((a, b) => a - b)
        const percentile = ratio => latencies.length === 0
          ? 0
          : latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * ratio))]
        const windowFailureKinds = {}
        for (const event of events) {
          if (event.failureKind !== undefined) {
            windowFailureKinds[event.failureKind] = (windowFailureKinds[event.failureKind] ?? 0) + 1
          }
        }
        const windowCompleted = events.filter(event => event.ok === true).length
        const windowFinished = events.length
        return send(response, 200, {
          ...counters,
          sessions: await store.list(),
          uptimeSeconds: Math.floor(process.uptime()),
          window: {
            windowMs,
            count: events.length,
            completed: windowCompleted,
            successRate: windowFinished === 0 ? 0 : Math.round((windowCompleted / windowFinished) * 1000) / 10,
            p50: percentile(0.5),
            p95: percentile(0.95),
            p99: percentile(0.99),
            failureKinds: windowFailureKinds,
          },
        })
      }
      if (request.method === 'GET' && url.pathname === '/metrics') {
        const text = [
          `collab_result_notify_attempts ${metrics.resultNotifyAttempts}`,
          `collab_result_notify_delivered ${metrics.resultNotifyDelivered}`,
          `collab_result_retry_attempts ${metrics.resultRetryAttempts}`,
          `collab_result_acked ${metrics.resultAck}`,
          `collab_task_result_latency_ms_sum ${metrics.resultLatencySum}`,
          `collab_task_result_latency_ms_count ${metrics.resultLatencyCount}`,
          ...metrics.resultLatencyBuckets.map(bucket =>
            `collab_task_result_latency_ms_bucket{le="${bucket.le}"} ${bucket.count}`),
          `collab_task_result_latency_ms_bucket{le="+Inf"} ${metrics.resultLatencyCount}`,
          ...Object.entries(metrics.failureKinds).map(([kind, count]) =>
            `collab_task_failures_total{kind="${kind}"} ${count}`),
          '',
        ].join('\n')
        response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' })
        response.end(text)
        return
      }
      if (request.method === 'GET' && url.pathname === '/v1/admin/audit') {
        requireRegistryToken(request, registryToken)
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit') ?? 50) || 50))
        const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0) || 0)
        return send(response, 200, {
          events: await auditStore.list({
            limit,
            offset,
            kind: url.searchParams.get('kind') ?? undefined,
            datasetName: url.searchParams.get('datasetName') ?? undefined,
          }),
          limit,
          offset,
        })
      }
      if (request.method === 'GET' && url.pathname === '/v1/datasets') {
        const session = await requireSession(request)
        return send(response, 200, {
          datasets: await datasetStore.list({ namespace: session.namespace, sessionId: session.sessionId }),
        })
      }
      if (request.method === 'PUT' && datasetNameMatch(url, /^\/v1\/datasets\/([^/]+)$/) !== undefined) {
        const session = await requireSession(request)
        const datasetName = datasetNameMatch(url, /^\/v1\/datasets\/([^/]+)$/)
        const body = await readJson(request)
        const existing = await datasetStore.get(datasetName)
        if (existing !== undefined && existing.deletedAt === undefined && existing.ownerSessionId !== session.sessionId) {
          throw httpError(403, 'DATASET_FORBIDDEN', `dataset ${datasetName} is owned by another session`)
        }
        await datasetStore.upsert({
          datasetName,
          namespace: existing?.namespace ?? session.namespace,
          ownerSessionId: session.sessionId,
          currentVersion: String(body.version ?? 'v1'),
          manifestSha256: typeof body.manifestSha256 === 'string' ? body.manifestSha256 : undefined,
          visibility: ['namespace', 'private', 'explicit'].includes(body.visibility) ? body.visibility : 'namespace',
        })
        await recordAudit('dataset.publish', {
          sessionId: session.sessionId,
          datasetName,
          detail: { version: String(body.version ?? 'v1') },
        })
        return send(response, 200, { dataset: await datasetStore.get(datasetName) })
      }
      const datasetPath = url.pathname.match(/^\/v1\/datasets\/([^/]+)$/)
      if (datasetPath !== null && request.method === 'GET') {
        const session = await requireSession(request)
        const datasetName = decodeURIComponent(datasetPath[1])
        const dataset = await datasetStore.get(datasetName)
        if (dataset === undefined || dataset.deletedAt !== undefined) {
          throw httpError(404, 'DATASET_NOT_FOUND', `unknown dataset: ${datasetName}`)
        }
        const decision = await datasetStore.authorize({ datasetName, namespace: session.namespace, sessionId: session.sessionId })
        if (!decision.allow) throw httpError(403, 'DATASET_FORBIDDEN', decision.reason)
        return send(response, 200, { dataset })
      }
      if (datasetPath !== null && request.method === 'DELETE') {
        const sessionId = request.headers['x-collab-session-id']
        if (typeof sessionId === 'string' && sessionId.length > 0) {
          const session = await requireSession(request)
          const dataset = await datasetStore.get(decodeURIComponent(datasetPath[1]))
          if (dataset === undefined || dataset.ownerSessionId !== session.sessionId) {
            throw httpError(403, 'DATASET_FORBIDDEN', 'only the owner may remove a dataset')
          }
        } else {
          requireRegistryToken(request, registryToken)
        }
        await datasetStore.remove(decodeURIComponent(datasetPath[1]))
        await recordAudit('dataset.delete', {
          sessionId: typeof request.headers['x-collab-session-id'] === 'string' ? request.headers['x-collab-session-id'] : undefined,
          datasetName: decodeURIComponent(datasetPath[1]),
        })
        return send(response, 200, { ok: true })
      }
      const authorizePath = url.pathname.match(/^\/v1\/datasets\/([^/]+)\/authorize$/)
      if (authorizePath !== null && request.method === 'POST') {
        requireRegistryToken(request, registryToken)
        const body = await readJson(request)
        const datasetName = decodeURIComponent(authorizePath[1])
        const decision = await datasetStore.authorize({
          datasetName,
          namespace: typeof body.namespace === 'string' ? body.namespace : undefined,
          sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        })
        await recordAudit('dataset.authorize', {
          datasetName,
          detail: { namespace: body.namespace, allow: decision.allow, reason: decision.reason },
        })
        return send(response, 200, decision)
      }
      const aclPath = url.pathname.match(/^\/v1\/datasets\/([^/]+)\/acl$/)
      if (aclPath !== null && request.method === 'POST') {
        const session = await requireSession(request)
        const datasetName = decodeURIComponent(aclPath[1])
        const dataset = await datasetStore.get(datasetName)
        if (dataset === undefined || dataset.ownerSessionId !== session.sessionId) {
          throw httpError(403, 'DATASET_FORBIDDEN', 'only the owner may change the ACL')
        }
        const body = await readJson(request)
        const subjectType = body.subjectType === 'session' ? 'session' : 'namespace'
        if (typeof body.subjectId !== 'string' || body.subjectId.length === 0) {
          throw httpError(400, 'INVALID_ACL', 'subjectId is required')
        }
        await datasetStore.setAcl(datasetName, subjectType, body.subjectId, 'read')
        await recordAudit('dataset.acl', {
          sessionId: session.sessionId,
          datasetName,
          detail: { subjectType, subjectId: body.subjectId },
        })
        return send(response, 200, { ok: true })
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
        const requester = typeof request.headers['x-collab-session-id'] === 'string'
          ? request.headers['x-collab-session-id']
          : undefined
        if (requester !== undefined) {
          const session = await store.authenticate(requester, bearerToken(request) ?? '')
          if (session === undefined) throw httpError(401, 'REQUESTER_TOKEN_REQUIRED', 'a valid requester session token is required')
        }
        await taskStore.setTask(task.taskId, sessionId, requester)
        if (await hub.dispatch(sessionId, task)) {
          return send(response, 202, { taskId: task.taskId, queued: false })
        }
        await queue.enqueue(sessionId, task)
        return send(response, 202, { taskId: task.taskId, queued: true })
      }
      const taskCancelMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)\/cancel$/)
      if (taskCancelMatch !== null && request.method === 'POST') {
        requireRegistryToken(request, registryToken)
        const taskId = decodeURIComponent(taskCancelMatch[1])
        const sessionId = await taskStore.getTaskOwner(taskId)
        if (sessionId === undefined) throw httpError(404, 'TASK_NOT_FOUND', `unknown task: ${taskId}`)
        const requester = await taskStore.getRequester(taskId)
        await taskStore.setResult(taskId, { ok: false, at: Date.now(), summary: 'cancelled', failureKind: 'cancelled' })
        await taskStore.setStatus(taskId, 'cancelled')
        metrics.failureKinds.cancelled = (metrics.failureKinds.cancelled ?? 0) + 1
        await hub.cancel(sessionId, taskId)
        if (requester !== undefined) {
          metrics.resultNotifyAttempts += 1
          const delivered = await hub.notify(requester, {
            type: 'task.result',
            taskId,
            result: { ok: false, at: Date.now(), summary: 'cancelled', cancelled: true },
          })
          if (delivered) metrics.resultNotifyDelivered += 1
        }
        return send(response, 200, { ok: true, taskId })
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
        const allowedFailureKinds = new Set(['execution', 'timeout', 'cancelled', 'failed', 'rejected'])
        const failureKind = body.ok === true
          ? undefined
          : (typeof body.failureKind === 'string' && allowedFailureKinds.has(body.failureKind) ? body.failureKind : 'failed')
        await taskStore.setResult(taskId, {
          ok: body.ok === true,
          at: Date.now(),
          summary: typeof body.summary === 'string' ? body.summary.slice(0, 2000) : undefined,
          artifacts: Array.isArray(body.artifacts)
            ? body.artifacts.filter(item => typeof item === 'string').slice(0, 100)
            : undefined,
          failureKind,
        })
        if (failureKind !== undefined) {
          metrics.failureKinds[failureKind] = (metrics.failureKinds[failureKind] ?? 0) + 1
        }
        const createdAt = await taskStore.getTaskCreatedAt(taskId)
        if (createdAt !== undefined) {
          const latency = Math.max(0, Date.now() - createdAt)
          metrics.resultLatencySum += latency
          metrics.resultLatencyCount += 1
          for (const bucket of metrics.resultLatencyBuckets) {
            if (latency <= bucket.le) bucket.count += 1
          }
        }
        if (createdAt !== undefined) {
          metrics.resultEvents.push({
            at: Date.now(),
            latency: Math.max(0, Date.now() - createdAt),
            ok: body.ok === true,
            ...(failureKind === undefined ? {} : { failureKind }),
          })
          if (metrics.resultEvents.length > 10_000) metrics.resultEvents.shift()
        }
        const requester = await taskStore.getRequester(taskId)
        if (requester !== undefined) {
          metrics.resultNotifyAttempts += 1
          const delivered = await hub.notify(requester, {
            type: 'task.result',
            taskId,
            result: await taskStore.getResult(taskId),
          })
          if (delivered) metrics.resultNotifyDelivered += 1
        }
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
      const cardMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/card$/)
      if (cardMatch !== null && request.method === 'PATCH') {
        const session = await requireSession(request)
        const target = decodeURIComponent(cardMatch[1])
        if (session.sessionId !== target) throw httpError(403, 'SESSION_FORBIDDEN', 'session token does not match the target')
        const body = await readJson(request)
        if (body.card === null || typeof body.card !== 'object' || typeof body.card.name !== 'string') {
          throw httpError(400, 'INVALID_CARD', 'card.name is required')
        }
        const updated = await store.updateCard(target, bearerToken(request) ?? '', body.card)
        if (updated === undefined) throw httpError(404, 'SESSION_NOT_FOUND', `unknown session: ${target}`)
        return send(response, 200, { session: updated })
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
  const datasetStore = createDatasetStore({
    datasetStore: injectedDatasetStore,
    db: db ?? store.db,
    pool: store.pool,
  })
  const auditStore = createAuditStore({
    auditStore: injectedAuditStore,
    db: db ?? store.db,
    pool: store.pool,
  })
  const recordAudit = async (kind, fields) => {
    try {
      await auditStore.append({ kind, ...fields })
    } catch { /* audit must not break the operation */ }
  }
  const queue = injectedQueue ?? new MemoryQueue()
  const hub = attachStream(server, { store, results: taskStore, queue, presence, onAck: () => { metrics.resultAck += 1 } })
  const sweeper = setInterval(() => { void store.sweep(); void taskStore.sweep(taskTtlMs); void auditStore.sweep(auditTtlMs) }, 10_000)
  sweeper.unref?.()
  const notifyAttempts = new Map()
  const resultRetry = setInterval(async () => {
    try {
      const pending = await taskStore.pendingNotifications()
      const active = new Set()
      for (const entry of pending) {
        active.add(entry.taskId)
        const attempts = notifyAttempts.get(entry.taskId) ?? 0
        if (attempts >= maxResultNotifications) continue
        metrics.resultRetryAttempts += 1
        const delivered = await hub.notify(entry.requesterSessionId, {
          type: 'task.result',
          taskId: entry.taskId,
          result: entry.result,
        })
        if (delivered) notifyAttempts.set(entry.taskId, attempts + 1)
      }
      for (const taskId of notifyAttempts.keys()) {
        if (!active.has(taskId)) notifyAttempts.delete(taskId)
      }
    } catch { /* best-effort retry */ }
  }, resultRetryMs)
  resultRetry.unref?.()
  server.on('close', () => {
    clearInterval(sweeper)
    clearInterval(resultRetry)
    presence.stop()
    if (db !== undefined) db.close()
  })
  return { server, store, hub, results: taskStore, taskStore, datasetStore, db, ready }
}

function datasetNameMatch(url, pattern) {
  const match = url.pathname.match(pattern)
  if (match === null) return undefined
  const name = decodeURIComponent(match[1])
  if (!/^[A-Za-z0-9._-]{1,200}$/u.test(name)) throw httpError(400, 'INVALID_DATASET_NAME', 'invalid dataset name')
  return name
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
<h2>Datasets</h2>
<table><thead><tr><th>Dataset</th><th>Namespace</th><th>Owner</th><th>Version</th><th>Visibility</th></tr></thead><tbody id="datasets"></tbody></table>
<h2>Audit</h2>
<table><thead><tr><th>Kind</th><th>Dataset / Session</th><th>Detail</th><th>Created</th></tr></thead><tbody id="audit"></tbody></table>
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
    $('datasets').replaceChildren(...data.datasets.map(dataset => row([
      dataset.datasetName,
      dataset.namespace,
      dataset.ownerSessionId,
      dataset.currentVersion,
      dataset.deletedAt === undefined ? dataset.visibility : 'deleted',
    ])))
    $('audit').replaceChildren(...data.audit.map(event => row([
      event.kind,
      event.datasetName ?? event.sessionId ?? '',
      event.detail === undefined ? '' : JSON.stringify(event.detail),
      new Date(event.createdAt).toLocaleString(),
    ])))
    $('status').textContent = data.sessions.length + ' session(s), ' + data.tasks.length + ' recent task(s), '
      + data.datasets.length + ' dataset(s), ' + data.audit.length + ' audit event(s)'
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
