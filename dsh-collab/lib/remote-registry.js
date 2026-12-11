import { RemoteStream } from './remote-stream.js'

/**
 * Remote registry client used when the plugin runs with `registryMode: 'remote'`.
 * The local file registry stays the default and is untouched by this module.
 */
export function buildAgentCard({ sessionId, preset, orgId, registryUrl }) {
  const supervisor = preset === 'supervisor'
  const wsUrl = `${registryUrl.replace(/^http/u, 'ws').replace(/\/+$/u, '')}/v1/stream`
  return {
    protocolVersion: '1.0',
    name: `dsh-${supervisor ? 'supervisor' : 'collab'}-${sessionId.slice(-8)}`,
    description: `DSH ${supervisor ? 'supervisor' : 'collaboration'} session`,
    version: '1.0.0',
    provider: { organization: orgId, url: registryUrl },
    supportedInterfaces: [
      { url: wsUrl, protocolBinding: 'json-rpc/2.0', protocolVersion: '1.0' },
    ],
    capabilities: { streaming: true },
    skills: [
      supervisor
        ? { id: 'collab.coordinate', name: 'Coordinate workers', tags: ['supervisor'] }
        : { id: 'data.produce', name: 'Produce dataset rounds', tags: ['collab'] },
    ],
    securitySchemes: {
      oidc: {
        type: 'openIdConnect',
        openIdConnectUrl: `${registryUrl.replace(/\/+$/u, '')}/.well-known/openid-configuration`,
      },
    },
    extensions: { org: orgId, labels: { preset, sessionId }, preset },
  }
}

export class RemoteRegistry {
  constructor({ url, orgId, namespace, proof, token, autoRegister = true, heartbeatSeconds = 30, fetchImpl = fetch, warn = () => {}, onTask = undefined, WebSocketImpl = globalThis.WebSocket, maxTaskBytes = 64 * 1024 }) {
    this.url = String(url).replace(/\/+$/u, '')
    this.orgId = orgId
    this.namespace = namespace ?? orgId
    this.proof = proof
    this.token = token
    this.autoRegister = autoRegister
    this.heartbeatSeconds = heartbeatSeconds
    this.fetchImpl = fetchImpl
    this.warn = warn
    this.onTask = onTask
    this.WebSocketImpl = WebSocketImpl
    this.maxTaskBytes = maxTaskBytes
    this.sessions = new Map()
    this.streams = new Map()
  }

  card(sessionId, preset) {
    return buildAgentCard({ sessionId, preset, orgId: this.orgId, registryUrl: this.url })
  }

  async request(path, { method = 'GET', token, body } = {}) {
    const headers = { 'content-type': 'application/json' }
    if (this.token !== undefined) headers['x-registry-token'] = this.token
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    const response = await this.fetchImpl(`${this.url}${path}`, {
      method,
      headers,
      signal: AbortSignal.timeout(5000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    let payload = {}
    try { payload = await response.json() } catch { /* tolerate empty */ }
    if (!response.ok) {
      const error = new Error(`${response.status} ${payload.error?.code ?? 'ERROR'} ${payload.error?.message ?? ''}`.trim())
      error.status = response.status
      error.code = payload.error?.code
      throw error
    }
    return payload
  }

  async register({ sessionId, preset }) {
    const existing = this.sessions.get(sessionId)
    if (existing !== undefined) {
      this.openStream(sessionId, existing.token)
      await this.heartbeat(sessionId)
      return existing
    }
    if (this.proof === undefined || this.proof === null) {
      this.warn('remote registry proof is not configured; skipping registration')
      return undefined
    }
    const card = this.card(sessionId, preset)
    const registered = await this.request('/v1/sessions', {
      method: 'POST',
      body: {
        sessionId,
        namespace: this.namespace,
        proof: this.proof,
        card,
        leaseSeconds: this.heartbeatSeconds * 2,
      },
    })
    const state = { token: registered.sessionToken, card, timer: undefined }
    this.sessions.set(sessionId, state)
    this.startHeartbeat(sessionId)
    this.openStream(sessionId, state.token)
    return registered
  }

  startHeartbeat(sessionId) {
    const state = this.sessions.get(sessionId)
    if (state === undefined || state.timer !== undefined) return
    const timer = setInterval(() => { void this.heartbeat(sessionId) }, this.heartbeatSeconds * 1000)
    timer.unref?.()
    state.timer = timer
  }

  async heartbeat(sessionId) {
    const state = this.sessions.get(sessionId)
    if (state === undefined) return undefined
    try {
      return await this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {
        method: 'POST',
        token: state.token,
      })
    } catch (error) {
      this.warn(`remote registry heartbeat failed for ${sessionId}: ${error.message}`)
      if (error.status === 401 || error.status === 404 || error.status === 410) {
        this.stop(sessionId)
        this.sessions.delete(sessionId)
      }
      return undefined
    }
  }

  openStream(sessionId, token) {
    if (this.streams.has(sessionId)) return
    const stream = new RemoteStream({
      url: `${this.url.replace(/^http/u, 'ws')}/v1/stream`,
      sessionId,
      token,
      WebSocketImpl: this.WebSocketImpl,
      warn: this.warn,
      onTask: task => this.onTask?.(sessionId, task),
      onClosed: () => {
        if (this.streams.get(sessionId) === stream) this.streams.delete(sessionId)
      },
    })
    this.streams.set(sessionId, stream)
    stream.start()
  }

  stop(sessionId) {
    const state = this.sessions.get(sessionId)
    if (state?.timer !== undefined) clearInterval(state.timer)
    if (state !== undefined) state.timer = undefined
    this.streams.get(sessionId)?.close()
  }

  async unregister(sessionId) {
    const state = this.sessions.get(sessionId)
    if (state === undefined) return
    this.stop(sessionId)
    try {
      await this.request(`/v1/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        token: state.token,
      })
    } catch (error) {
      this.warn(`remote registry unregister failed for ${sessionId}: ${error.message}`)
    }
    this.sessions.delete(sessionId)
  }

  async list({ skill, label } = {}) {
    const query = new URLSearchParams()
    if (typeof skill === 'string') query.set('skill', skill)
    if (typeof label === 'string') query.set('label', label)
    return this.request(`/v1/sessions${query.size > 0 ? `?${query}` : ''}`)
  }

  async task(sessionId, task) {
    const size = Buffer.byteLength(JSON.stringify(task), 'utf8')
    if (size > this.maxTaskBytes) {
      throw new Error(`remote task payload is ${size} bytes; the control-plane limit is ${this.maxTaskBytes} bytes`)
    }
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/tasks`, {
      method: 'POST',
      body: { task },
    })
  }

  async taskResult(taskId) {
    return this.request(`/v1/tasks/${encodeURIComponent(taskId)}`)
  }

  async reportTask(taskId, ok, sessionId) {
    const state = sessionId === undefined ? undefined : this.sessions.get(sessionId)
    return this.request(`/v1/tasks/${encodeURIComponent(taskId)}/result`, {
      method: 'POST',
      body: { ok: ok === true },
      token: state?.token,
    })
  }

  async close() {
    for (const sessionId of [...this.sessions.keys()]) {
      await this.unregister(sessionId)
    }
    for (const stream of [...this.streams.values()]) stream.close()
    this.streams.clear()
  }
}
