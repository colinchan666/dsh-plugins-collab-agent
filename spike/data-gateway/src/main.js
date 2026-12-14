import path from 'node:path'
import { DataStore } from '../../../dsh-collab/lib/data-store.js'
import { createDataGateway } from './server.js'
import { createRegistryAuthorizer } from './registry-authorizer.js'

const sharedRoot = process.env.COLLAB_SHARED_ROOT
if (typeof sharedRoot !== 'string' || sharedRoot.length === 0) {
  console.error('COLLAB_SHARED_ROOT is required (the shared root that contains data/)')
  process.exit(1)
}
const port = Number(process.env.PORT ?? 8790)
const token = process.env.DATA_GATEWAY_TOKEN ?? process.env.REGISTRY_TOKEN
const namespaceTokens = parseTokens(process.env.DATA_GATEWAY_NAMESPACE_TOKENS)
const hasNamespaceTokens = Object.keys(namespaceTokens).length > 0
const allowed = new Set(
  String(process.env.DATA_GATEWAY_DATASETS ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length > 0),
)
const dataStore = new DataStore(path.join(sharedRoot, 'data'))
const registryUrl = process.env.REGISTRY_URL
const registryToken = process.env.REGISTRY_TOKEN
const authorize = registryUrl !== undefined && registryUrl.length > 0
  ? createRegistryAuthorizer({ registryUrl, registryToken })
  : (allowed.size === 0 ? undefined : ({ namespace, datasetName }) => allowed.has(`${namespace}:${datasetName}`) || allowed.has(datasetName))
const { server } = createDataGateway({
  dataStore,
  token: hasNamespaceTokens ? undefined : token,
  namespaceTokens: hasNamespaceTokens ? namespaceTokens : undefined,
  authorize,
})
server.listen(port, () => {
  console.log(`collab data gateway listening on http://127.0.0.1:${port}`)
  console.log(allowed.size === 0
    ? 'dataset ACL: all published datasets (token still required)'
    : `dataset ACL: ${[...allowed].join(', ')}`)
  if (hasNamespaceTokens) console.log(`namespace tokens: ${Object.keys(namespaceTokens).join(', ')}`)
  console.log(authorize === undefined ? 'ACL: token only' : (registryUrl ? `ACL: registry ${registryUrl}` : 'ACL: environment datasets'))
})

let stopping = false
function shutdown() {
  if (stopping) return
  stopping = true
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)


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
