/** Versioned supervisor-owned shared datasets. */
import fs from 'node:fs'
import path from 'node:path'
import { withFileLock, readJson, writeJson, mkdirp } from './layout.js'

const NAME = /^[a-z0-9][a-z0-9._-]{1,63}$/
const STATUS = new Set(['pending_audit', 'audited', 'deprecated'])
const normalizeName = name => String(name ?? '').trim().toLowerCase()

export class DataStore {
  constructor(root) { this.root = path.resolve(root) }
  supervisorPath(supervisor) { return path.join(this.root, '.supervisors', `${supervisor}.json`) }
  supervisorConfig(supervisor) {
    const config = readJson(this.supervisorPath(supervisor))
    return config === undefined ? { supervisor, writerSessionId: null, auditorSessionId: null } : config
  }
  setWriter(supervisor, writerSessionId) {
    const config = this.supervisorConfig(supervisor)
    config.writerSessionId = writerSessionId
    mkdirp(path.dirname(this.supervisorPath(supervisor)), 0o755)
    writeJson(this.supervisorPath(supervisor), config)
    return config
  }
  setAuditor(supervisor, auditorSessionId) {
    const config = this.supervisorConfig(supervisor)
    config.auditorSessionId = auditorSessionId
    mkdirp(path.dirname(this.supervisorPath(supervisor)), 0o755)
    writeJson(this.supervisorPath(supervisor), config)
    return config
  }
  beginWrite(supervisor, name, sessionId, fromVersion = undefined) {
    const config = this.supervisorConfig(supervisor)
    if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
    const metadata = this.update(name, data => {
      if (data.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      const open = data.versions.find(item => item.status === 'draft' || item.status === 'pending_audit')
      if (open !== undefined) return
      const baseId = fromVersion ?? data.currentVersion
      const base = data.versions.find(item => item.id === baseId)
      if (base !== undefined && base.status !== 'published' && base.status !== 'rejected') throw new Error('base version is not readable')
      const highest = data.versions.reduce((max, item) => Math.max(max, Number(item.id.slice(1)) || 0), Number((data.currentVersion ?? 'v0').slice(1)) || 0)
      const next = highest + 1
      const version = `v${next}`
      const dir = this.versionPath(data.datasetName, version)
      if (base !== undefined) fs.cpSync(this.versionPath(data.datasetName, base.id), dir, { recursive: true })
      else mkdirp(dir, 0o755)
      data.versions.push({ id: version, status: 'draft', createdAt: Date.now(), createdBy: sessionId, fresh_date: data.fresh_date })
      data.status = 'draft'
    })
    const open = metadata.versions.find(item => item.status === 'draft' || item.status === 'pending_audit')
    return this.versionPath(metadata.datasetName, open.id)
  }
  submitWrite(supervisor, name, sessionId) {
    const config = this.supervisorConfig(supervisor)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
      const draft = metadata.versions.find(item => item.status === 'draft')
      if (draft === undefined) throw new Error('no draft version to submit')
      if (config.auditorSessionId === null) { draft.status = 'published'; draft.publishedAt = Date.now(); metadata.currentVersion = draft.id; metadata.status = 'published' }
      else { draft.status = 'pending_audit'; metadata.status = 'pending_audit' }
    })
  }
  auditWrite(supervisor, name, version, decision, sessionId) {
    const config = this.supervisorConfig(supervisor)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (config.auditorSessionId !== null && config.auditorSessionId !== sessionId) throw new Error('session is not the designated data auditor')
      const item = metadata.versions.find(candidate => candidate.id === version)
      if (item === undefined || item.status !== 'pending_audit') throw new Error('version is not pending audit')
      item.auditedAt = Date.now(); item.auditedBy = sessionId
      if (decision === 'approve') { item.status = 'published'; metadata.currentVersion = item.id; metadata.status = 'published' }
      else { item.status = 'rejected'; metadata.status = metadata.currentVersion ? 'published' : 'draft' }
    })
  }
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
  currentPath(name) {
    const metadata = this.read(name)
    return metadata?.currentVersion === null || metadata?.currentVersion === undefined ? undefined : this.versionPath(metadata.datasetName, metadata.currentVersion)
  }
  pendingPath(name) {
    const metadata = this.read(name)
    const item = metadata?.versions.find(version => version.status === 'draft' || version.status === 'pending_audit')
    return item === undefined ? undefined : this.versionPath(metadata.datasetName, item.id)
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
