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
  publish(name, version, { createdBy = null, fromSession = null, freshDate = null } = {}) {
    const datasetName = normalizeName(name)
    const versionId = String(version ?? '').trim()
    if (!/^v[0-9]+$/u.test(versionId)) throw new Error('version must look like v1')
    return this.update(datasetName, metadata => {
      if (metadata.versions.some(item => item.id === versionId)) throw new Error(`version already exists: ${versionId}`)
      const dir = this.versionPath(datasetName, versionId)
      mkdirp(dir, 0o755)
      const staging = fromSession === null ? undefined : this.stagingPath(datasetName, fromSession)
      if (staging !== undefined && fs.existsSync(staging)) fs.cpSync(staging, dir, { recursive: true })
      const spec = path.join(this.datasetDir(datasetName), 'data_spec.md')
      if (!fs.existsSync(spec)) throw new Error('data_spec.md is required before publish')
      metadata.versions.push({ id: versionId, path: `versions/${versionId}`, status: 'pending_audit', fresh_date: freshDate ?? metadata.fresh_date, createdAt: Date.now(), createdBy })
      metadata.status = 'pending_audit'
    })
  }
  markAudited(name, version) {
    return this.update(name, metadata => {
      const item = version === undefined
        ? metadata.versions[metadata.versions.length - 1]
        : metadata.versions.find(candidate => candidate.id === version)
      if (item === undefined) throw new Error('unknown dataset version')
      item.status = 'audited'
      item.auditedAt = Date.now()
      metadata.currentVersion = item.id
      metadata.status = 'audited'
      metadata.fresh_date = item.fresh_date ?? metadata.fresh_date
    })
  }
  pathFor(name, sessionId, version) {
    const metadata = this.read(name)
    if (metadata === undefined) return undefined
    const grant = metadata.grants.find(item => item.sessionId === sessionId)
    if (grant?.read !== true) return undefined
    const selected = version ?? metadata.currentVersion ?? metadata.versions[metadata.versions.length - 1]?.id
    if (typeof selected !== 'string' || !metadata.versions.some(item => item.id === selected)) return undefined
    return this.versionPath(metadata.datasetName, selected)
  }
  setStatus(name, status) {
    if (!STATUS.has(status)) throw new Error('invalid dataset status')
    return this.update(name, metadata => { metadata.status = status })
  }
  revoke(name, sessionId) {
    return this.update(name, metadata => { metadata.grants = metadata.grants.filter(grant => grant.sessionId !== sessionId) })
  }
  listForSession(sessionId, { supervisor = false } = {}) {
    return this.list().filter(dataset => supervisor ? dataset.owner === sessionId : dataset.owner === sessionId || dataset.grants.some(grant => grant.sessionId === sessionId))
  }
  canWrite(name, sessionId) {
    const metadata = this.read(name)
    return metadata?.owner === sessionId || metadata?.grants.some(grant => grant.sessionId === sessionId && grant.write === true) === true
  }
  versionPath(name, version) { return path.join(this.datasetDir(name), 'versions', version) }
  stagingPath(name, sessionId) { return path.join(this.datasetDir(name), 'staging', sessionId) }
  pathForWrite(name, sessionId) {
    const metadata = this.read(name)
    if (metadata === undefined) return undefined
    const grant = metadata.grants.find(item => item.sessionId === sessionId)
    if (metadata.owner !== sessionId && grant?.write !== true) return undefined
    return this.stagingPath(metadata.datasetName, sessionId)
  }
}
