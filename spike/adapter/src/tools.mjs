const DEFAULT_REGISTRY = 'http://127.0.0.1:8787'

export function createRegistryTools({ registryUrl = DEFAULT_REGISTRY, registryToken, fetchImpl = fetch } = {}) {
  const tokens = new Map()

  const request = async (path, options = {}) => {
    const headers = { 'content-type': 'application/json' }
    if (registryToken !== undefined) headers['x-registry-token'] = registryToken
    if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`
    const response = await fetchImpl(`${registryUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    })
    let payload = {}
    try { payload = await response.json() } catch { /* tolerate empty bodies */ }
    if (!response.ok) {
      throw new Error(`${response.status} ${payload.error?.code ?? 'ERROR'} ${payload.error?.message ?? ''}`.trim())
    }
    return payload
  }

  const tools = [
    {
      name: 'collab_registry_publish',
      description: 'Register this agent session with the organization collaboration registry.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string' },
          namespace: { type: 'string' },
          card: { type: 'object' },
          proof: { type: 'object' },
          leaseSeconds: { type: 'number' },
        },
        required: ['namespace', 'card', 'proof'],
        additionalProperties: false,
      },
      execute: async args => {
        const body = await request('/v1/sessions', { method: 'POST', body: args })
        tokens.set(body.sessionId, body.sessionToken)
        return JSON.stringify({ sessionId: body.sessionId, epoch: body.epoch, retryAfter: body.retryAfter })
      },
    },
    {
      name: 'collab_registry_list',
      description: 'Discover registered sessions by capability (skill) or label.',
      parameters: {
        type: 'object',
        properties: { skill: { type: 'string' }, label: { type: 'string' } },
        additionalProperties: false,
      },
      execute: async args => {
        const query = new URLSearchParams()
        if (typeof args?.skill === 'string') query.set('skill', args.skill)
        if (typeof args?.label === 'string') query.set('label', args.label)
        const body = await request(`/v1/sessions${query.size > 0 ? `?${query}` : ''}`)
        return JSON.stringify({ sessions: body.sessions ?? [] })
      },
    },
    {
      name: 'collab_registry_heartbeat',
      description: 'Renew the lease of a session registered by this adapter.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
        required: ['sessionId'],
        additionalProperties: false,
      },
      execute: async args => {
        const token = tokens.get(args.sessionId)
        if (token === undefined) throw new Error('session is not registered by this adapter')
        const body = await request(`/v1/sessions/${encodeURIComponent(args.sessionId)}/heartbeat`, { method: 'POST', token })
        return JSON.stringify({ sessionId: body.sessionId, retryAfter: body.retryAfter })
      },
    },
    {
      name: 'collab_registry_unregister',
      description: 'Remove a session registered by this adapter from the registry.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
        required: ['sessionId'],
        additionalProperties: false,
      },
      execute: async args => {
        const token = tokens.get(args.sessionId)
        if (token === undefined) throw new Error('session is not registered by this adapter')
        await request(`/v1/sessions/${encodeURIComponent(args.sessionId)}`, { method: 'DELETE', token })
        tokens.delete(args.sessionId)
        return JSON.stringify({ ok: true })
      },
    },
    {
      name: 'collab_registry_task',
      description: 'Dispatch a structured task to a registered session over its stream.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' }, task: { type: 'object' } },
        required: ['sessionId', 'task'],
        additionalProperties: false,
      },
      execute: async args => {
        const body = await request(`/v1/sessions/${encodeURIComponent(args.sessionId)}/tasks`, {
          method: 'POST',
          body: { task: args.task },
        })
        return JSON.stringify({ taskId: body.taskId })
      },
    },
    {
      name: 'collab_registry_task_result',
      description: 'Read the result of a dispatched task.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
        additionalProperties: false,
      },
      execute: async args => {
        const body = await request(`/v1/tasks/${encodeURIComponent(args.taskId)}`)
        return JSON.stringify(body)
      },
    },
  ]
  return tools
}
