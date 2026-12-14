/**
 * Ask the registry whether a namespace may read one dataset.
 *
 * The gateway keeps a short positive/negative cache so a burst of file reads
 * does not multiply into one registry request per file.
 */
export function createRegistryAuthorizer({
  registryUrl,
  registryToken,
  fetchImpl = fetch,
  cacheMs = 30_000,
  now = () => Date.now(),
} = {}) {
  const url = String(registryUrl).replace(/\/+$/u, '')
  const cache = new Map()
  return async ({ namespace, datasetName } = {}) => {
    if (typeof namespace !== 'string' || namespace.length === 0 || typeof datasetName !== 'string' || datasetName.length === 0) {
      return false
    }
    const key = `${namespace}\0${datasetName}`
    const hit = cache.get(key)
    if (hit !== undefined && hit.expires > now()) return hit.allow
    try {
      const response = await fetchImpl(`${url}/v1/datasets/${encodeURIComponent(datasetName)}/authorize`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(registryToken === undefined ? {} : { 'x-registry-token': registryToken }),
        },
        body: JSON.stringify({ namespace }),
      })
      if (!response.ok) {
        cache.set(key, { allow: false, expires: now() + cacheMs })
        return false
      }
      const payload = await response.json()
      const allow = payload.allow === true
      cache.set(key, { allow, expires: now() + cacheMs })
      return allow
    } catch {
      return false
    }
  }
}
