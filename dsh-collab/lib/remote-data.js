import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Minimal data-plane client for the registry's data gateway.
 *
 * The registry only carries control messages; dataset content is fetched
 * directly from the gateway and verified by sha256 before it is written.
 */
export class RemoteData {
  constructor({ url, token, namespace, fetchImpl = fetch }) {
    this.url = String(url).replace(/\/+$/u, '')
    this.token = token
    this.namespace = namespace
    this.fetchImpl = fetchImpl
  }

  headers() {
    const headers = {}
    if (this.token !== undefined) headers.authorization = `Bearer ${this.token}`
    if (typeof this.namespace === 'string' && this.namespace.length > 0) {
      headers['x-collab-namespace'] = this.namespace
    }
    return headers
  }

  async manifest(datasetName, version) {
    const query = version === undefined ? '' : `?version=${encodeURIComponent(version)}`
    const response = await this.fetchImpl(
      `${this.url}/v1/datasets/${encodeURIComponent(datasetName)}/manifest${query}`,
      { headers: this.headers(), signal: AbortSignal.timeout(5000) },
    )
    if (!response.ok) throw new Error(`manifest failed: HTTP ${response.status}`)
    return response.json()
  }

  async pull(datasetName, { version, dest } = {}) {
    const manifest = await this.manifest(datasetName, version)
    if (manifest.version === null || manifest.version === undefined) {
      throw new Error('dataset has no published version')
    }
    const root = path.resolve(dest)
    fs.mkdirSync(root, { recursive: true })
    const files = []
    for (const entry of manifest.files) {
      const target = path.resolve(root, entry.path)
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        throw new Error(`manifest path escapes the destination: ${entry.path}`)
      }
      const query = new URLSearchParams({ version: manifest.version, path: entry.path })
      const response = await this.fetchImpl(
        `${this.url}/v1/datasets/${encodeURIComponent(datasetName)}/files?${query}`,
        { headers: this.headers(), signal: AbortSignal.timeout(30000) },
      )
      if (!response.ok) throw new Error(`download failed: ${entry.path} HTTP ${response.status}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (entry.oversized === true) {
        files.push({ path: entry.path, bytes: bytes.length, skipped: true })
        continue
      }
      const digest = crypto.createHash('sha256').update(bytes).digest('hex')
      if (digest !== entry.sha256) throw new Error(`hash mismatch: ${entry.path}`)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, bytes)
      files.push({ path: entry.path, bytes: bytes.length })
    }
    return { datasetName, version: manifest.version, dest: root, files }
  }
}
