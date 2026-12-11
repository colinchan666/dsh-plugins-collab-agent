import { spawn } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const portA = Number(process.env.PORT_A ?? 8891)
const portB = Number(process.env.PORT_B ?? 8892)
const proxyPort = Number(process.env.PROXY_PORT ?? 8893)
const databaseUrl = process.env.DATABASE_URL
const redisUrl = process.env.REDIS_URL
if (typeof databaseUrl !== 'string' || typeof redisUrl !== 'string') {
  console.error('DATABASE_URL and REDIS_URL are required for a two-replica run')
  process.exit(1)
}

const env = {
  ...process.env,
  DATABASE_URL: databaseUrl,
  REDIS_URL: redisUrl,
  NAMESPACE_TOKENS: process.env.NAMESPACE_TOKENS ?? 'org-quant=dev-quant',
  REGISTRY_TOKEN: process.env.REGISTRY_TOKEN ?? 'dev-registry',
}
const children = [portA, portB].map(port => spawn(process.execPath, ['src/main.js'], {
  cwd: root,
  env: { ...env, PORT: String(port) },
  stdio: 'inherit',
}))

async function waitFor(port) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) return
    } catch { /* not ready */ }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error(`replica on ${port} did not become healthy`)
}

let cursor = 0
const nextPort = () => {
  const port = cursor % 2 === 0 ? portA : portB
  cursor += 1
  return port
}

const server = http.createServer((request, response) => {
  const upstream = http.request({
    host: '127.0.0.1',
    port: nextPort(),
    path: request.url,
    method: request.method,
    headers: request.headers,
  }, upstreamResponse => {
    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers)
    upstreamResponse.pipe(response)
  })
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502)
    response.end('bad gateway')
  })
  request.pipe(upstream)
})

server.on('upgrade', (request, socket, head) => {
  const upstream = net.connect(nextPort(), '127.0.0.1', () => {
    const lines = [`${request.method} ${request.url} HTTP/1.1`]
    for (const [name, value] of Object.entries(request.headers)) {
      lines.push(`${name}: ${Array.isArray(value) ? value.join(', ') : value}`)
    }
    lines.push('', '')
    upstream.write(lines.join('\r\n'))
    if (head !== undefined && head.length > 0) upstream.write(head)
    socket.pipe(upstream)
    upstream.pipe(socket)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})

function shutdown() {
  server.close()
  for (const child of children) child.kill('SIGTERM')
  setTimeout(() => process.exit(0), 200)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

try {
  await Promise.all([waitFor(portA), waitFor(portB)])
  server.listen(proxyPort, () => {
    console.log(`replica A: http://127.0.0.1:${portA}`)
    console.log(`replica B: http://127.0.0.1:${portB}`)
    console.log(`proxy:     http://127.0.0.1:${proxyPort} (round-robin, WS upgrade supported)`)
  })
} catch (error) {
  console.error(error.message)
  shutdown()
  process.exitCode = 1
}
