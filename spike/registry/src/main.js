import { createRegistryServer } from './server.js'

const port = Number(process.env.PORT ?? 8787)
const namespaceTokens = parseTokens(process.env.NAMESPACE_TOKENS)
const oidc = process.env.OIDC_ISSUER === undefined ? undefined : {
  issuer: process.env.OIDC_ISSUER,
  audience: process.env.OIDC_AUDIENCE ?? 'collab-registry',
  jwksUrl: process.env.OIDC_JWKS_URL,
}
let store
let bus
let queue
if (process.env.DATABASE_URL) {
  const { PostgresStore } = await import('./postgres-store.js')
  store = await PostgresStore.connect({ connectionString: process.env.DATABASE_URL })
}
if (process.env.REDIS_URL) {
  const { RedisBus } = await import('./redis-bus.js')
  const { RedisQueue } = await import('./queue.js')
  bus = await RedisBus.connect({ url: process.env.REDIS_URL })
  queue = await RedisQueue.connect({ url: process.env.REDIS_URL })
}
const { server } = createRegistryServer({
  namespaceTokens,
  registryToken: process.env.REGISTRY_TOKEN,
  oidc,
  dbFile: store === undefined ? process.env.DB_FILE : undefined,
  store,
  bus,
  queue,
  taskTtlMs: Number(process.env.TASK_TTL_MS ?? 86_400_000),
  auditTtlMs: Number(process.env.AUDIT_TTL_MS ?? 30 * 86_400_000),
  resultRetryMs: Number(process.env.RESULT_RETRY_MS ?? 10_000),
  maxResultNotifications: Number(process.env.MAX_RESULT_NOTIFICATIONS ?? 5),
})
server.listen(port, () => {
  console.log(`collab registry spike listening on http://127.0.0.1:${port}`)
})

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  await new Promise(resolve => server.close(resolve))
  await store?.close?.()
  await bus?.close?.()
  await queue?.close?.()
  process.exit(0)
}
process.on('SIGINT', () => { void shutdown() })
process.on('SIGTERM', () => { void shutdown() })

function parseTokens(text) {
  const tokens = {}
  for (const entry of String(text ?? '').split(',')) {
    const separator = entry.indexOf('=')
    if (separator < 0) continue
    const namespace = entry.slice(0, separator).trim()
    const value = entry.slice(separator + 1).trim()
    if (namespace.length > 0 && value.length > 0) tokens[namespace] = value
  }
  return tokens
}
