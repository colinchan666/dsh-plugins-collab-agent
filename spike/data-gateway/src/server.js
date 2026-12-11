import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

export function createDataGateway({ dataStore, token, namespaceTokens, authorize } = {}) {
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const access = await checkAccess(request, url, { token, namespaceTokens, authorize })
    if (!access.ok) return json(response, access.status, { error: { code: access.code, message: access.message } })
    const manifestMatch = url.pathname.match(/^\/v1\/datasets\/([^/]+)\/manifest$/)
    if (manifestMatch !== null && request.method === 'GET') {
      try {
        const manifest = dataStore.manifest(decodeURIComponent(manifestMatch[1]), url.searchParams.get('version') ?? undefined)
        return json(response, 200, manifest)
      } catch (error) {
        return json(response, 404, { error: { code: 'DATASET_NOT_FOUND', message: error.message } })
      }
    }
    const fileMatch = url.pathname.match(/^\/v1\/datasets\/([^/]+)\/files$/)
    if (fileMatch !== null && request.method === 'GET') {
      try {
        const manifest = dataStore.manifest(decodeURIComponent(fileMatch[1]), url.searchParams.get('version') ?? undefined)
        const filePath = url.searchParams.get('path') ?? ''
        const entry = manifest.files.find(file => file.path === filePath)
        if (entry === undefined) {
          return json(response, 404, { error: { code: 'FILE_NOT_FOUND', message: 'unknown file' } })
        }
        const root = path.resolve(manifest.path)
        const full = path.resolve(root, filePath)
        if (full !== root && !full.startsWith(`${root}${path.sep}`)) {
          return json(response, 400, { error: { code: 'INVALID_PATH', message: 'path escapes the version directory' } })
        }
        response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': entry.size })
        fs.createReadStream(full).pipe(response)
        return
      } catch (error) {
        return json(response, 404, { error: { code: 'DATASET_NOT_FOUND', message: error.message } })
      }
    }
    json(response, 404, { error: { code: 'NOT_FOUND', message: 'unknown route' } })
  })
  return { server }
}

function json(response, status, body) {
  const payload = JSON.stringify(body)
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) })
  response.end(payload)
}


function bearerToken(request) {
  const header = request.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined
  return header.slice('Bearer '.length)
}

async function checkAccess(request, url, { token, namespaceTokens, authorize }) {
  const namespaceHeader = request.headers['x-collab-namespace']
  const namespace = typeof namespaceHeader === 'string' && namespaceHeader.length > 0 ? namespaceHeader : undefined
  if (namespaceTokens !== undefined && namespaceTokens !== null) {
    const expected = namespace === undefined ? undefined : namespaceTokens[namespace]
    const supplied = bearerToken(request) ?? request.headers['x-registry-token']
    if (typeof expected !== 'string' || expected.length === 0 || supplied !== expected) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'a valid namespace token is required' }
    }
  } else if (token !== undefined && token !== '') {
    const supplied = bearerToken(request) ?? request.headers['x-registry-token']
    if (supplied !== token) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'data gateway token is required' }
    }
  }
  if (typeof authorize !== 'function') return { ok: true }
  const datasetName = decodeURIComponent(url.pathname.split('/')[3] ?? '')
  const decision = await authorize({
    request,
    namespace,
    datasetName,
    version: url.searchParams.get('version') ?? undefined,
    path: url.searchParams.get('path') ?? undefined,
    action: url.pathname.endsWith('/manifest') ? 'manifest' : 'file',
  })
  if (decision === true || decision === undefined) return { ok: true }
  if (decision === false) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: `dataset ${datasetName} is not readable` }
  }
  return {
    ok: false,
    status: decision.status ?? 403,
    code: decision.code ?? 'FORBIDDEN',
    message: decision.message ?? `dataset ${datasetName} is not readable`,
  }
}
