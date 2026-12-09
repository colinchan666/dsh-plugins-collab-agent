import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

export function createDataGateway({ dataStore }) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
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
