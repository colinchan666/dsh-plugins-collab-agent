import { RemoteStream } from './remote-stream.js'

/** Exchange the GitHub Actions ambient OIDC request for an ID token. */
export async function githubOidcToken({ audience, env = process.env, fetchImpl = fetch } = {}) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  if (typeof url !== 'string' || url.length === 0 || typeof bearer !== 'string' || bearer.length === 0) {
    throw new Error('github-oidc proof requires ACTIONS_ID_TOKEN_REQUEST_URL and ACTIONS_ID_TOKEN_REQUEST_TOKEN')
  }
  const target = new URL(url)
  if (typeof audience === 'string' && audience.length > 0) target.searchParams.set('audience', audience)
  const response = await fetchImpl(target, {
    headers: { authorization: `Bearer ${bearer}`, accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`github oidc token request failed: ${response.status}`)
  const payload = await response.json()
  if (typeof payload.value !== 'string' || payload.value.length === 0) {
    throw new Error('github oidc token response has no value')
  }
  return payload.value
}

/**
 * Remote registry client used when the plugin runs with `registryMode: 'remote'`.
 * The local file registry stays the default and is untouched by this module.
 */
export function buildAgentCard({ sessionId, preset, orgId, registryUrl, datasets = [], capacity = 1 }) {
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
      ...datasets.map(name => ({ id: `dataset:${name}`, name: `Dataset ${name}`, tags: ['dataset'] })),
    ],
    securitySchemes: {
      oidc: {
        type: 'openIdConnect',
        openIdConnectUrl: `${registryUrl.replace(/\/+$/u, '')}/.well-known/openid-configuration`,
      },
    },
    extensions: { org: orgId, labels: { preset, sessionId }, preset, capacity },
  }
}

export class RemoteRegistry {
  constructor({ url, orgId, namespace, proof, token, autoRegister = true, heartbeatSeconds = 30, fetchImpl = fetch, warn = () => {}, onTask = undefined, onCancel = undefined, onResult = undefined, WebSocketImpl = globalThis.WebSocket, maxTaskBytes = 64 * 1024, tokenStore = undefined, oidcTokenProvider = undefined, capacity = 1 }) {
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
    this.onCancel = onCancel
    this.onResult = onResult
    this.WebSocketImpl = WebSocketImpl
    this.maxTaskBytes = maxTaskBytes
    this.tokenStore = tokenStore
    this.oidcTokenProvider = oidcTokenProvider
    this.capacity = capacity
    this.sessions = new Map()
    this.streams = new Map()
  }

  card(sessionId, preset, datasets = []) {
    return buildAgentCard({ sessionId, preset, orgId: this.orgId, registryUrl: this.url, datasets, capacity: this.capacity })
  }

  async request(path, { method = 'GET', token, body, sessionId } = {}) {
    const headers = { 'content-type': 'application/json' }
    if (this.token !== undefined) headers['x-registry-token'] = this.token
    if (token !== undefined) headers.authorization = `Bearer ${token}`
    if (sessionId !== undefined) headers['x-collab-session-id'] = sessionId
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

  async resolveProof() {
    const proof = this.proof
    if (proof?.type !== 'github-oidc' && proof?.type !== 'oidc') return proof
    if (typeof proof.token === 'string' && proof.token.length > 0) return proof
    if (typeof proof.value === 'string' && proof.value.length > 0) return proof
    if (this.oidcTokenProvider !== undefined) {
      return { ...proof, token: await this.oidcTokenProvider(proof) }
    }
    if (proof.type === 'github-oidc') {
      return { ...proof, token: await githubOidcToken({ audience: proof.audience, fetchImpl: this.fetchImpl }) }
    }
    throw new Error('oidc proof requires a token provider')
  }

  async resume(sessionId, preset, datasets = []) {
    if (this.tokenStore === undefined) return undefined
    let token
    try {
      token = await this.tokenStore.read(sessionId)
    } catch (error) {
      this.warn(`remote registry token read failed for ${sessionId}: ${error.message}`)
      return undefined
    }
    if (typeof token !== 'string' || token.length === 0) return undefined
    try {
      const heartbeat = await this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {
        method: 'POST',
        token,
      })
      const state = { token, preset, card: this.card(sessionId, preset, datasets), timer: undefined }
      this.sessions.set(sessionId, state)
      this.startHeartbeat(sessionId)
      this.openStream(sessionId, token)
      return { sessionId, sessionToken: token, retryAfter: heartbeat?.retryAfter, resumed: true }
    } catch (error) {
      if (error.status === 401 || error.status === 404 || error.status === 410) {
        await this.forgetToken(sessionId)
        return undefined
      }
      throw error
    }
  }

  async rememberToken(sessionId, token) {
    if (this.tokenStore === undefined) return
    try {
      await this.tokenStore.write(sessionId, token)
    } catch (error) {
      this.warn(`remote registry token persist failed for ${sessionId}: ${error.message}`)
    }
  }

  async forgetToken(sessionId) {
    if (this.tokenStore === undefined) return
    try {
      await this.tokenStore.delete(sessionId)
    } catch (error) {
      this.warn(`remote registry token delete failed for ${sessionId}: ${error.message}`)
    }
  }

  async register({ sessionId, preset, datasets = [] }) {
    const existing = this.sessions.get(sessionId)
    if (existing !== undefined) {
      this.openStream(sessionId, existing.token)
      await this.heartbeat(sessionId)
      return existing
    }
    const resumed = await this.resume(sessionId, preset, datasets)
    if (resumed !== undefined) return resumed
    if (this.proof === undefined || this.proof === null) {
      this.warn('remote registry proof is not configured; skipping registration')
      return undefined
    }
    const proof = await this.resolveProof()
    const card = this.card(sessionId, preset, datasets)
    const registered = await this.request('/v1/sessions', {
      method: 'POST',
      body: {
        sessionId,
        namespace: this.namespace,
        proof,
        card,
        leaseSeconds: this.heartbeatSeconds * 2,
      },
    })
    const state = { token: registered.sessionToken, preset, card, timer: undefined }
    this.sessions.set(sessionId, state)
    await this.rememberToken(sessionId, state.token)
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
        await this.forgetToken(sessionId)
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
      onCancel: taskId => this.onCancel?.(sessionId, taskId),
      onResult: message => this.onResult?.(sessionId, message),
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
      await this.forgetToken(sessionId)
    } catch (error) {
      this.warn(`remote registry unregister failed for ${sessionId}: ${error.message}`)
      if (error.status === 401 || error.status === 404 || error.status === 410) {
        await this.forgetToken(sessionId)
      }
    }
    this.sessions.delete(sessionId)
  }

  async list({ skill, label } = {}) {
    const query = new URLSearchParams()
    if (typeof skill === 'string') query.set('skill', skill)
    if (typeof label === 'string') query.set('label', label)
    return this.request(`/v1/sessions${query.size > 0 ? `?${query}` : ''}`)
  }

  async task(sessionId, task, requesterSessionId) {
    const size = Buffer.byteLength(JSON.stringify(task), 'utf8')
    if (size > this.maxTaskBytes) {
      throw new Error(`remote task payload is ${size} bytes; the control-plane limit is ${this.maxTaskBytes} bytes`)
    }
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/tasks`, {
      method: 'POST',
      body: { task },
      sessionId: requesterSessionId,
      token: requesterSessionId === undefined ? undefined : this.sessions.get(requesterSessionId)?.token,
    })
  }

  async taskResult(taskId) {
    return this.request(`/v1/tasks/${encodeURIComponent(taskId)}`)
  }

  async refreshCard(sessionId, datasets = []) {
    const state = this.sessions.get(sessionId)
    if (state === undefined) return undefined
    return this.request(`/v1/sessions/${encodeURIComponent(sessionId)}/card`, {
      method: 'PATCH',
      token: state.token,
      sessionId,
      body: { card: this.card(sessionId, state.preset, datasets) },
    })
  }

  async registerDataset(sessionId, { datasetName, version, manifestSha256, visibility = 'namespace' }) {
    const state = this.sessions.get(sessionId)
    if (state === undefined) {
      this.warn(`remote dataset registration skipped: session ${sessionId} is not registered`)
      return undefined
    }
    return this.request(`/v1/datasets/${encodeURIComponent(datasetName)}`, {
      method: 'PUT',
      token: state.token,
      sessionId,
      body: { version, manifestSha256, visibility },
    })
  }

  async removeDataset(sessionId, datasetName) {
    const state = this.sessions.get(sessionId)
    if (state === undefined) return undefined
    return this.request(`/v1/datasets/${encodeURIComponent(datasetName)}`, {
      method: 'DELETE',
      token: state.token,
      sessionId,
    })
  }

  async cancelTask(taskId) {
    return this.request(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' })
  }

  async reportTask(taskId, ok, sessionId, result = {}) {
    const state = sessionId === undefined ? undefined : this.sessions.get(sessionId)
    return this.request(`/v1/tasks/${encodeURIComponent(taskId)}/result`, {
      method: 'POST',
      body: {
        ok: ok === true,
        ...(typeof result.summary === 'string' ? { summary: result.summary } : {}),
        ...(Array.isArray(result.artifacts) ? { artifacts: result.artifacts } : {}),
        ...(typeof result.failureKind === 'string' ? { failureKind: result.failureKind } : {}),
      },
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
