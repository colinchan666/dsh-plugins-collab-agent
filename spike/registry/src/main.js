import { createRegistryServer } from './server.js'

const port = Number(process.env.PORT ?? 8787)
const namespaceTokens = parseTokens(process.env.NAMESPACE_TOKENS)
const { server } = createRegistryServer({
  namespaceTokens,
  registryToken: process.env.REGISTRY_TOKEN,
})
server.listen(port, () => {
  console.log(`collab registry spike listening on http://127.0.0.1:${port}`)
})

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
