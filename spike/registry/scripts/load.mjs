import crypto from 'node:crypto'

const base = process.env.REGISTRY_URL ?? 'http://127.0.0.1:8787'
const namespace = process.env.LOAD_NAMESPACE ?? 'org-quant'
const proof = process.env.LOAD_PROOF ?? 'dev-quant'
const registryToken = process.env.REGISTRY_TOKEN
const sessionCount = Number(process.env.LOAD_SESSIONS ?? 20)
const taskCount = Number(process.env.LOAD_TASKS ?? 200)
const timeoutMs = Number(process.env.LOAD_TIMEOUT_MS ?? 30_000)

if (typeof WebSocket !== 'function') {
  console.error('this load script requires Node 22 with global WebSocket')
  process.exit(1)
}

const headers = {
  'content-type': 'application/json',
  ...(registryToken === undefined ? {} : { 'x-registry-token': registryToken }),
}
const sessions = []
const sockets = []
const started = new Map()
const latencies = []

function pct(values, ratio) {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
}

async function register(index) {
  const sessionId = `load-${index}`
  const response = await fetch(`${base}/v1/sessions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      sessionId,
      namespace,
      proof: { type: 'token', value: proof },
      card: { name: sessionId, skills: [{ id: 'data.produce' }] },
    }),
  })
  if (!response.ok) throw new Error(`register failed: HTTP ${response.status}`)
  return { sessionId, ...(await response.json()) }
}

async function connect(session) {
  const url = `${base.replace(/^http/u, 'ws')}/v1/stream`
  const socket = new WebSocket(url)
  sockets.push(socket)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  socket.send(JSON.stringify({ type: 'hello', sessionId: session.sessionId, token: session.sessionToken }))
  socket.onmessage = event => {
    const message = JSON.parse(event.data)
    if (message.type !== 'task.assign') return
    const begin = started.get(message.task.taskId)
    if (begin !== undefined) latencies.push(Date.now() - begin)
    socket.send(JSON.stringify({ type: 'task.result', taskId: message.task.taskId, ok: true }))
  }
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('welcome timeout')), timeoutMs)
    const check = event => {
      const message = JSON.parse(event.data)
      if (message.type === 'welcome') {
        clearTimeout(timer)
        socket.removeEventListener('message', check)
        resolve()
      }
    }
    socket.addEventListener('message', check)
  })
  return socket
}

try {
  for (let index = 0; index < sessionCount; index += 1) {
    const session = await register(index)
    sessions.push(session)
    await connect(session)
  }
  console.log(`registered ${sessions.length} sessions`)

  for (let index = 0; index < taskCount; index += 1) {
    const session = sessions[index % sessions.length]
    const taskId = `load-task-${index}-${crypto.randomUUID()}`
    started.set(taskId, Date.now())
    const response = await fetch(`${base}/v1/sessions/${encodeURIComponent(session.sessionId)}/tasks`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ task: { taskId, kind: 'load' } }),
    })
    if (!response.ok) throw new Error(`dispatch failed: HTTP ${response.status}`)
  }

  const deadline = Date.now() + timeoutMs
  while (latencies.length < taskCount && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  console.log(`delivered ${latencies.length}/${taskCount}`)
  console.log(`p50=${pct(latencies, 0.5)}ms p95=${pct(latencies, 0.95)}ms max=${Math.max(0, ...latencies)}ms`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  for (const socket of sockets) {
    try { socket.close() } catch { /* closed */ }
  }
  for (const session of sessions) {
    try {
      await fetch(`${base}/v1/sessions/${encodeURIComponent(session.sessionId)}`, {
        method: 'DELETE',
        headers: { ...headers, authorization: `Bearer ${session.sessionToken}` },
      })
    } catch { /* best effort */ }
  }
}
