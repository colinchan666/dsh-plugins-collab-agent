import crypto from 'node:crypto'

export function createOidcVerifier({
  issuer,
  audience,
  jwksUrl,
  fetchImpl = fetch,
  now = () => Date.now(),
  cacheMs = 60_000,
} = {}) {
  if (typeof issuer !== 'string' || typeof jwksUrl !== 'string') {
    throw new Error('issuer and jwksUrl are required')
  }
  let cache = { at: 0, keys: new Map() }

  const loadKeys = async (force = false) => {
    if (!force && cache.keys.size > 0 && now() - cache.at < cacheMs) return cache.keys
    const response = await fetchImpl(jwksUrl, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`JWKS fetch failed: HTTP ${response.status}`)
    const body = await response.json()
    const keys = new Map()
    for (const jwk of body.keys ?? []) {
      if (typeof jwk.kid !== 'string') continue
      try { keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })) } catch { /* skip invalid keys */ }
    }
    cache = { at: now(), keys }
    return keys
  }

  return async function verifyToken(token) {
    if (typeof token !== 'string' || token.length === 0) throw new Error('token is required')
    const parts = token.split('.')
    if (parts.length !== 3) throw new Error('token is not a JWT')
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (header.alg !== 'RS256') throw new Error(`unsupported alg: ${header.alg}`)
    let keys = await loadKeys()
    let key = keys.get(header.kid)
    if (key === undefined) {
      keys = await loadKeys(true)
      key = keys.get(header.kid)
    }
    if (key === undefined) throw new Error(`unknown kid: ${header.kid}`)
    const valid = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))
    if (!valid) throw new Error('invalid signature')
    if (payload.iss !== issuer) throw new Error(`unexpected issuer: ${payload.iss}`)
    const audienceClaim = Array.isArray(payload.aud) ? payload.aud : [payload.aud]
    if (!audienceClaim.includes(audience)) throw new Error('unexpected audience')
    const at = Math.floor(now() / 1000)
    if (typeof payload.exp === 'number' && payload.exp < at) throw new Error('token expired')
    if (typeof payload.nbf === 'number' && payload.nbf > at) throw new Error('token not yet valid')
    return payload
  }
}
