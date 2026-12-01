/** Versioned supervisor-owned shared datasets. */
import fs from 'node:fs'
import path from 'node:path'
import { withFileLock, readJson, writeJson, mkdirp } from './layout.js'

const NAME = /^[a-z0-9][a-z0-9._-]{1,63}$/
const STATUS = new Set(['pending_audit', 'audited', 'deprecated'])
const normalizeName = name => String(name ?? '').trim().toLowerCase()

export class DataStore {
  constructor(root) { this.root = path.resolve(root) }
  datasetDir(name) { return path.join(this.root, name) }
  metadataPath(name) { return path.join(this.datasetDir(name), 'data.json') }
  read(name) { return readJson(this.metadataPath(name)) }
  list() {
    let entries
    try { entries = fs.readdirSync(this.root, { withFileTypes: true }) } catch { return [] }
    return entries.filter(entry => entry.isDirectory()).map(entry => this.read(entry.name)).filter(Boolean)
  }
  create({ name, displayName, description = '', owner, visibility = 'private', freshDate = null, status = 'pending_audit' }) {
    const datasetName = normalizeName(name)
    if (!NAME.test(datasetName)) throw new Error('datasetName must be a lowercase semantic slug')
    if (this.read(datasetName) !== undefined) throw new Error(`dataset already exists: ${datasetName}`)
    if (!STATUS.has(status)) throw new Error('invalid dataset status')
    const dir = this.datasetDir(datasetName)
    mkdirp(dir, 0o755)
    mkdirp(path.join(dir, 'versions'), 0o755)
    fs.writeFileSync(path.join(dir, 'data_spec.md'), `# Data Spec: ${datasetName}\n\n## 用途与应用范围\n\n## 数据来源\n\n## 字段定义\n\n## 时点语义\n\n## 数据鲜度\n\n## 覆盖范围与局限性\n`, { mode: 0o644 })
    const metadata = {
      version: 1, datasetName, displayName: String(displayName ?? datasetName), description,
      owner, visibility, status, fresh_date: freshDate, currentVersion: null,
      createdAt: Date.now(), updatedAt: Date.now(), versions: [], grants: [],
    }
    writeJson(this.metadataPath(datasetName), metadata)
    return metadata
  }
  update(name, mutate) {
    const datasetName = normalizeName(name)
    return withFileLock(this.metadataPath(datasetName), () => {
      const metadata = this.read(datasetName)
      if (metadata === undefined) throw new Error(`unknown dataset: ${datasetName}`)
      mutate(metadata)
      metadata.updatedAt = Date.now()
      writeJson(this.metadataPath(datasetName), metadata)
      return metadata
    })
  }
  grant(name, sessionId, { read = true, write = false } = {}) {
    return this.update(name, metadata => {
      const grant = metadata.grants.find(item => item.sessionId === sessionId)
      if (grant === undefined) metadata.grants.push({ sessionId, read: read === true, write: write === true })
      else { grant.read = read === true; grant.write = write === true }
    })
  }
  setStatus(name, status) {
    if (!STATUS.has(status)) throw new Error('invalid dataset status')
    return this.update(name, metadata => { metadata.status = status })
  }
  versionPath(name, version) { return path.join(this.datasetDir(name), 'versions', version) }
}
