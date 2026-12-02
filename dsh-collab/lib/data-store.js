/** Versioned supervisor-owned shared datasets. */
import fs from 'node:fs'
import path from 'node:path'
import { withFileLock, readJson, writeJson, mkdirp } from './layout.js'

const NAME = /^[a-z0-9][a-z0-9._-]*$/
const NAME_MAX = 63
const PREFIX = /^[a-z0-9][a-z0-9._-]{0,7}$/
const DATASET_STATUS = new Set(['draft', 'pending_audit', 'published', 'deprecated'])
const normalizeName = name => String(name ?? '').trim().toLowerCase()
const normalizePrefix = prefix => {
  const value = String(prefix ?? '').trim().toLowerCase()
  if (value.length === 0) return undefined
  if (!PREFIX.test(value)) return undefined
  return /[.-]$/.test(value) ? value : `${value}-`
}

export class DataStore {
  constructor(root) { this.root = path.resolve(root) }
  supervisorDir() { return path.join(this.root, '.supervisors') }
  supervisorPath(supervisor) { return path.join(this.supervisorDir(), `${supervisor}.json`) }
  listSupervisorConfigs() {
    let entries
    try { entries = fs.readdirSync(this.supervisorDir(), { withFileTypes: true }) } catch { return [] }
    return entries
      .filter(entry => entry.isFile() && entry.name.endsWith('.json') && !entry.name.startsWith('.'))
      .map(entry => path.join(this.supervisorDir(), entry.name))
  }
  supervisorConfig(supervisor) {
    const config = readJson(this.supervisorPath(supervisor))
    return config === undefined
      ? { supervisor, datasetPrefix: null, writerSessionId: null, auditorSessionId: null }
      : { datasetPrefix: null, writerSessionId: null, auditorSessionId: null, ...config }
  }
  setPrefix(supervisor, prefix) {
    const normalized = normalizePrefix(prefix)
    if (normalized === undefined) throw new Error('dataset prefix must be at most 8 characters (lowercase letters, digits, . _ -)')
    // Serialize prefix assignments with a single global lock so two supervisors
    // cannot claim the same prefix concurrently.
    return withFileLock(path.join(this.supervisorDir(), '.prefixes'), () => {
      for (const file of this.listSupervisorConfigs()) {
        if (path.basename(file, '.json') === supervisor) continue
        const other = readJson(file)
        if (other?.datasetPrefix === normalized) {
          throw new Error(`dataset prefix is already in use by another supervisor: ${normalized}`)
        }
      }
      const config = this.supervisorConfig(supervisor)
      config.datasetPrefix = normalized
      writeJson(this.supervisorPath(supervisor), config)
      return config
    })
  }
  resolveDatasetName(supervisor, name) {
    const config = this.supervisorConfig(supervisor)
    if (typeof config.datasetPrefix !== 'string' || config.datasetPrefix.length === 0) {
      throw new Error('configure a dataset name prefix before creating datasets')
    }
    const base = normalizeName(name)
    if (base.length === 0) throw new Error('dataset name is required')
    return `${config.datasetPrefix}${base}`
  }
  createForSupervisor(supervisor, args) {
    const name = this.resolveDatasetName(supervisor, args?.name)
    return this.create({ ...args, name, owner: supervisor })
  }
  setWriter(supervisor, writerSessionId) {
    return withFileLock(this.supervisorPath(supervisor), () => {
      const config = this.supervisorConfig(supervisor)
      if (typeof config.datasetPrefix !== 'string' || config.datasetPrefix.length === 0) {
        throw new Error('configure a dataset name prefix before adding a data writer')
      }
      config.writerSessionId = writerSessionId
      writeJson(this.supervisorPath(supervisor), config)
      return config
    })
  }
  setAuditor(supervisor, auditorSessionId) {
    return withFileLock(this.supervisorPath(supervisor), () => {
      const config = this.supervisorConfig(supervisor)
      config.auditorSessionId = auditorSessionId
      writeJson(this.supervisorPath(supervisor), config)
      return config
    })
  }
  datasetDir(name) { return path.join(this.root, name) }
  metadataPath(name) { return path.join(this.datasetDir(name), 'data.json') }
  versionPath(name, version) { return path.join(this.datasetDir(name), 'versions', version) }
  read(name) { return readJson(this.metadataPath(name)) }
  list() {
    let entries
    try { entries = fs.readdirSync(this.root, { withFileTypes: true }) } catch { return [] }
    return entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => this.read(entry.name))
      .filter(Boolean)
  }
  listOwned(supervisor) { return this.list().filter(dataset => dataset.owner === supervisor) }
  create({ name, displayName, description = '', owner, freshDate = null }) {
    const datasetName = normalizeName(name)
    if (!NAME.test(datasetName)) throw new Error('datasetName must be a lowercase semantic slug')
    if (datasetName.length > NAME_MAX) throw new Error(`dataset name must be at most ${NAME_MAX} characters (including the prefix)`)
    return withFileLock(this.metadataPath(datasetName), () => {
      if (this.read(datasetName) !== undefined) throw new Error(`dataset already exists: ${datasetName}`)
      const dir = this.datasetDir(datasetName)
      mkdirp(dir, 0o755)
      mkdirp(path.join(dir, 'versions'), 0o755)
      fs.writeFileSync(path.join(dir, 'data_spec.md'), `# Data Spec: ${datasetName}\n\n## 用途与应用范围\n\n## 数据来源\n\n## 字段定义\n\n## 时点语义\n\n## 数据鲜度\n\n## 覆盖范围与局限性\n`, { mode: 0o644 })
      const metadata = {
        version: 1, datasetName, displayName: String(displayName ?? datasetName), description,
        owner, status: 'draft', fresh_date: freshDate, currentVersion: null,
        createdAt: Date.now(), updatedAt: Date.now(), versions: [],
      }
      writeJson(this.metadataPath(datasetName), metadata)
      return metadata
    })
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
  currentPath(name) {
    const metadata = this.read(name)
    return metadata?.currentVersion === null || metadata?.currentVersion === undefined
      ? undefined
      : this.versionPath(metadata.datasetName, metadata.currentVersion)
  }
  pendingPath(name) {
    const metadata = this.read(name)
    const item = metadata?.versions.find(version => version.status === 'draft' || version.status === 'pending_audit')
    return item === undefined ? undefined : this.versionPath(metadata.datasetName, item.id)
  }
  beginWrite(supervisor, name, sessionId, fromVersion = undefined) {
    const config = this.supervisorConfig(supervisor)
    if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
    const metadata = this.update(name, data => {
      if (data.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      const draft = data.versions.find(item => item.status === 'draft')
      if (draft !== undefined) return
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
    const draft = metadata.versions.find(item => item.status === 'draft')
    if (draft === undefined) throw new Error('no draft version available')
    return this.versionPath(metadata.datasetName, draft.id)
  }
  submitWrite(supervisor, name, sessionId) {
    const config = this.supervisorConfig(supervisor)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
      const draft = metadata.versions.find(item => item.status === 'draft')
      if (draft === undefined) throw new Error('no draft version to submit')
      if (config.auditorSessionId === null) {
        draft.status = 'published'
        draft.publishedAt = Date.now()
        metadata.currentVersion = draft.id
        metadata.status = 'published'
      } else {
        draft.status = 'pending_audit'
        metadata.status = 'pending_audit'
      }
    })
  }
  auditWrite(supervisor, name, version, decision, sessionId) {
    const config = this.supervisorConfig(supervisor)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (config.auditorSessionId === null || config.auditorSessionId !== sessionId) throw new Error('session is not the designated data auditor')
      const item = metadata.versions.find(candidate => candidate.id === version)
      if (item === undefined || item.status !== 'pending_audit') throw new Error('version is not pending audit')
      item.auditedAt = Date.now()
      item.auditedBy = sessionId
      if (decision === 'approve') {
        item.status = 'published'
        metadata.currentVersion = item.id
        metadata.status = 'published'
      } else {
        item.status = 'rejected'
        metadata.status = metadata.currentVersion ? 'published' : 'draft'
      }
    })
  }
  setStatus(name, status) {
    if (!DATASET_STATUS.has(status)) throw new Error('invalid dataset status')
    return this.update(name, metadata => { metadata.status = status })
  }
}
