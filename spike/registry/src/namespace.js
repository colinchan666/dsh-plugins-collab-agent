import dns from 'node:dns/promises'

export function httpError(status, code, message) {
  const error = new Error(message)
  error.status = status
  error.code = code
  return error
}

export async function verifyNamespace(namespace, proof, { namespaceTokens = {}, fetchImpl = fetch } = {}) {
  if (typeof namespace !== 'string' || namespace.length === 0) {
    throw httpError(400, 'MISSING_NAMESPACE', 'namespace is required')
  }
  if (proof === null || typeof proof !== 'object') {
    throw httpError(403, 'NAMESPACE_UNVERIFIED', 'namespace proof is required')
  }
  if (proof.type === 'token') {
    if (typeof proof.value !== 'string' || proof.value !== namespaceTokens[namespace]) {
      throw httpError(403, 'NAMESPACE_UNVERIFIED', `namespace ${namespace} proof is invalid`)
    }
    return
  }
  if (proof.type === 'http') {
    const url = proof.url ?? `https://${namespace}/.well-known/collab-verify.txt`
    let body
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(5000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      body = (await response.text()).trim()
    } catch (error) {
      throw httpError(403, 'NAMESPACE_UNVERIFIED', `namespace ${namespace} http proof failed: ${error.message}`)
    }
    if (body !== proof.value) throw httpError(403, 'NAMESPACE_UNVERIFIED', `namespace ${namespace} http proof mismatch`)
    return
  }
  if (proof.type === 'dns') {
    const host = proof.host ?? `_collab.${namespace}`
    let records
    try {
      records = await dns.resolveTxt(host)
    } catch (error) {
      throw httpError(403, 'NAMESPACE_UNVERIFIED', `namespace ${namespace} dns proof failed: ${error.message}`)
    }
    const values = records.map(parts => parts.join('')).map(value => value.trim())
    if (!values.includes(proof.value)) throw httpError(403, 'NAMESPACE_UNVERIFIED', `namespace ${namespace} dns proof mismatch`)
    return
  }
  throw httpError(403, 'NAMESPACE_UNVERIFIED', `unsupported proof type: ${proof.type}`)
}
