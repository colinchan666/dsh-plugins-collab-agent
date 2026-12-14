import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function createDataClient({ gatewayUrl, token, fetchImpl = fetch } = {}) {
  const headers = token === undefined ? {} : { authorization: `Bearer ${token}` }

  const client = {
    async manifest(datasetName, version) {
      const query = version === undefined ? '' : `?version=${encodeURIComponent(version)}`
      const response = await fetchImpl(`${gatewayUrl}/v1/datasets/${encodeURIComponent(datasetName)}/manifest${query}`, { headers })
      if (!response.ok) throw new Error(`manifest failed: HTTP ${response.status}`)
      return response.json()
    },

    async pull(datasetName, { version, dest } = {}) {
      const manifest = await client.manifest(datasetName, version)
      if (manifest.version === null || manifest.version === undefined) throw new Error('dataset has no published version')
      fs.mkdirSync(dest, { recursive: true })
      const files = []
      for (const entry of manifest.files) {
        const query = new URLSearchParams({ version: manifest.version, path: entry.path })
        const response = await fetchImpl(`${gatewayUrl}/v1/datasets/${encodeURIComponent(datasetName)}/files?${query}`, { headers })
        if (!response.ok) throw new Error(`download failed: ${entry.path} HTTP ${response.status}`)
        const bytes = Buffer.from(await response.arrayBuffer())
        if (entry.oversized === true) {
          files.push({ path: entry.path, bytes: bytes.length, skipped: true })
          continue
        }
        const digest = crypto.createHash('sha256').update(bytes).digest('hex')
        if (digest !== entry.sha256) throw new Error(`hash mismatch: ${entry.path}`)
        const target = path.join(dest, entry.path)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, bytes)
        files.push({ path: entry.path, bytes: bytes.length })
      }
      return { datasetName, version: manifest.version, dest, files }
    },
  }
  return client
}
