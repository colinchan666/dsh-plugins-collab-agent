/** Versioned supervisor-owned shared datasets. */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { withFileLock, readJson, writeJson, mkdirp } from './layout.js'

const NAME = /^[a-z0-9][a-z0-9._-]*$/
const NAME_MAX = 63
const PREFIX = /^[a-z0-9][a-z0-9._-]{0,7}$/
const DATASET_STATUS = new Set(['draft', 'pending_audit', 'published', 'deprecated'])
const ROUND_STATUS = new Set(['draft', 'pending_audit', 'approved', 'rejected'])
const AUDIT_POLICIES = new Set(['all', 'any', 'majority'])
const SCHEMA_VERSION = 2
const LEGACY_SPEC_FILE = 'data_spec.md'
const normalizeName = name => String(name ?? '').trim().toLowerCase()
const normalizePrefix = prefix => {
  const value = String(prefix ?? '').trim().toLowerCase()
  if (value.length === 0) return undefined
  if (!PREFIX.test(value)) return undefined
  return /[.-]$/.test(value) ? value : `${value}-`
}
const majorOfId = id => String(id).split('.')[0]
const roundOfId = id => Number(String(id).split('.')[1] ?? 0)

function diffJson(left, right, limit = 1000) {
  const added = []
  const removed = []
  const changed = []
  let budget = limit
  const walk = (a, b, at) => {
    if (budget <= 0) return
    if (Object.is(a, b)) return
    if (Array.isArray(a) && Array.isArray(b)) {
      const max = Math.max(a.length, b.length)
      for (let index = 0; index < max && budget > 0; index += 1) {
        if (index >= b.length) { removed.push(`${at}[${index}]`); budget -= 1 }
        else if (index >= a.length) { added.push(`${at}[${index}]`); budget -= 1 }
        else walk(a[index], b[index], `${at}[${index}]`)
      }
      return
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const key of keys) {
        if (budget <= 0) return
        const atKey = at === '' ? key : `${at}.${key}`
        if (!(key in a)) { added.push(atKey); budget -= 1 }
        else if (!(key in b)) { removed.push(atKey); budget -= 1 }
        else walk(a[key], b[key], atKey)
      }
      return
    }
    changed.push(at)
    budget -= 1
  }
  walk(left, right, '')
  return { added, removed, changed, truncated: budget <= 0 }
}

function validateSchema(value, schema, at = '$') {
  if (schema === null || typeof schema !== 'object') return []
  const errors = []
  if (typeof schema.type === 'string') {
    const actual = Array.isArray(value) ? 'array' : (value === null ? 'null' : typeof value)
    if (actual !== schema.type) errors.push(`${at} must be ${schema.type}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => JSON.stringify(item) === JSON.stringify(value))) {
    errors.push(`${at} must be one of the allowed values`)
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${at} must be >= ${schema.minimum}`)
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${at} must be <= ${schema.maximum}`)
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) if (!(key in value)) errors.push(`${at} is missing ${key}`)
    }
    if (schema.properties !== null && typeof schema.properties === 'object') {
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (key in value) errors.push(...validateSchema(value[key], sub, `${at}.${key}`))
      }
    }
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${at} must have at least ${schema.minItems} items`)
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${at} must have at most ${schema.maxItems} items`)
    if (schema.items !== undefined) {
      value.forEach((item, index) => errors.push(...validateSchema(item, schema.items, `${at}[${index}]`)))
    }
  }
  return errors
}

export class DataStore {
  constructor(root, options = {}) {
    this.root = path.resolve(root)
    this.archiveRetention = Number.isInteger(options.archiveRetention) && options.archiveRetention > 0 ? options.archiveRetention : 0
  }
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
    const base = { supervisor, datasetPrefix: null, writerSessionId: null, auditorSessionIds: [], auditPolicy: 'all' }
    if (config === undefined) return base
    const auditorSessionIds = Array.isArray(config.auditorSessionIds)
      ? [...new Set(config.auditorSessionIds.filter(id => typeof id === 'string' && id.length > 0))]
      : (typeof config.auditorSessionId === 'string' && config.auditorSessionId.length > 0 ? [config.auditorSessionId] : [])
    return {
      ...base,
      ...config,
      auditorSessionIds,
      auditPolicy: AUDIT_POLICIES.has(config.auditPolicy) ? config.auditPolicy : 'all',
    }
  }
  isWriterOrAuditor(sessionId) {
    for (const file of this.listSupervisorConfigs()) {
      const config = readJson(file)
      if (config === undefined) continue
      if (config.writerSessionId === sessionId) return true
      const auditors = Array.isArray(config.auditorSessionIds)
        ? config.auditorSessionIds
        : (typeof config.auditorSessionId === 'string' ? [config.auditorSessionId] : [])
      if (auditors.includes(sessionId)) return true
    }
    return false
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
      throw new Error('configure a dataset name prefix before creating datasets; call collab_data_set_prefix({ prefix: "<at most 8 chars, globally unique>" }) first')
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
        throw new Error('configure a dataset name prefix before adding a data writer; call collab_data_set_prefix({ prefix: "<at most 8 chars, globally unique>" }) first')
      }
      config.writerSessionId = writerSessionId
      writeJson(this.supervisorPath(supervisor), config)
      return config
    })
  }
  setAuditor(supervisor, auditorSessionId) {
    return withFileLock(this.supervisorPath(supervisor), () => {
      const config = this.supervisorConfig(supervisor)
      const auditorSessionIds = config.auditorSessionIds.includes(auditorSessionId)
        ? config.auditorSessionIds
        : [...config.auditorSessionIds, auditorSessionId]
      const next = { ...config, auditorSessionIds, auditorSessionId: auditorSessionIds[0] ?? null }
      writeJson(this.supervisorPath(supervisor), next)
      return next
    })
  }
  removeAuditor(supervisor, auditorSessionId) {
    return withFileLock(this.supervisorPath(supervisor), () => {
      const config = this.supervisorConfig(supervisor)
      const auditorSessionIds = config.auditorSessionIds.filter(id => id !== auditorSessionId)
      const next = { ...config, auditorSessionIds, auditorSessionId: auditorSessionIds[0] ?? null }
      writeJson(this.supervisorPath(supervisor), next)
      return next
    })
  }
  setAuditPolicy(supervisor, policy) {
    if (!AUDIT_POLICIES.has(policy)) throw new Error('audit policy must be all, any, or majority')
    return withFileLock(this.supervisorPath(supervisor), () => {
      const config = this.supervisorConfig(supervisor)
      const next = { ...config, auditPolicy: policy, auditorSessionId: config.auditorSessionIds[0] ?? null }
      writeJson(this.supervisorPath(supervisor), next)
      return next
    })
  }
  datasetDir(name) { return path.join(this.root, name) }
  metadataPath(name) { return path.join(this.datasetDir(name), 'data.json') }
  versionsDir(name) { return path.join(this.datasetDir(name), 'versions') }
  versionPath(name, version) { return path.join(this.versionsDir(name), version) }
  archiveRoot(name) { return path.join(this.datasetDir(name), 'archive') }
  archiveDir(name, major) { return path.join(this.archiveRoot(name), major) }

  /** Upgrade a v1 document in memory without touching the filesystem. */
  upgrade(raw) {
    if (raw === undefined || raw.version >= SCHEMA_VERSION) return raw
    const versions = (raw.versions ?? []).map(item => {
      if (item.kind !== undefined) return item
      if (item.status === 'published') return { ...item, kind: 'major', major: item.id }
      return { ...item, kind: 'round', major: item.id, round: 1, legacyDir: item.id }
    })
    const published = versions.find(item => item.kind === 'major')
    const openRound = versions.find(item => item.kind === 'round' && item.status !== 'approved')
    return {
      ...raw,
      version: SCHEMA_VERSION,
      versions,
      currentVersion: raw.currentVersion ?? published?.id ?? null,
      activeRound: raw.activeRound ?? openRound?.id ?? null,
    }
  }

  /** Rename legacy version directories and persist the v2 shape; callers hold the lock. */
  migrateLocked(metadata) {
    for (const item of metadata.versions) {
      if (item.legacyDir === undefined) continue
      const old = item.legacyDir
      const next = `${item.major}.1`
      const from = this.versionPath(metadata.datasetName, old)
      const to = this.versionPath(metadata.datasetName, next)
      if (fs.existsSync(from) && !fs.existsSync(to)) {
        try { fs.renameSync(from, to) } catch { fs.cpSync(from, to, { recursive: true }); fs.rmSync(from, { recursive: true, force: true }) }
      }
      item.id = next
      item.round = 1
      delete item.legacyDir
      if (metadata.activeRound === old) metadata.activeRound = next
      if (metadata.currentVersion === old) metadata.currentVersion = next
    }
    metadata.version = SCHEMA_VERSION
    return metadata
  }

  read(name) { return this.upgrade(readJson(this.metadataPath(name))) }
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
      mkdirp(this.versionsDir(datasetName), 0o755)
      fs.writeFileSync(path.join(dir, 'dataset-spec.md'), `# Dataset Spec: ${datasetName}\n\n## 用途与应用范围\n\n## 数据来源\n\n## 字段定义\n\n## 时点语义\n\n## 数据鲜度\n\n## 覆盖范围与局限性\n`, { mode: 0o644 })
      const metadata = {
        version: SCHEMA_VERSION, datasetName, displayName: String(displayName ?? datasetName), description,
        owner, status: 'draft', fresh_date: freshDate, currentVersion: null, activeRound: null, sharedWith: [],
        createdAt: Date.now(), updatedAt: Date.now(), versions: [],
      }
      writeJson(this.metadataPath(datasetName), metadata)
      return metadata
    })
  }
  rename(name, newName) {
    const from = normalizeName(name)
    const to = normalizeName(newName)
    if (!NAME.test(to) || to.length > NAME_MAX) throw new Error('datasetName must be a lowercase semantic slug')
    return withFileLock(this.metadataPath(from), () => {
      const metadata = this.read(from)
      if (metadata === undefined) throw new Error(`unknown dataset: ${from}`)
      if (this.read(to) !== undefined || fs.existsSync(this.datasetDir(to))) throw new Error(`dataset already exists: ${to}`)
      fs.renameSync(this.datasetDir(from), this.datasetDir(to))
      try { fs.unlinkSync(path.join(this.datasetDir(to), 'data.json.lock')) } catch { /* lock moved or absent */ }
      metadata.datasetName = to
      metadata.updatedAt = Date.now()
      writeJson(this.metadataPath(to), metadata)
      return metadata
    })
  }

  delete(name) {
    const datasetName = normalizeName(name)
    return withFileLock(this.metadataPath(datasetName), () => {
      const metadata = this.read(datasetName)
      if (metadata === undefined) throw new Error(`unknown dataset: ${datasetName}`)
      const trashRoot = path.join(this.root, '.deleted')
      mkdirp(trashRoot, 0o755)
      const target = path.join(trashRoot, datasetName)
      if (fs.existsSync(target)) throw new Error(`deleted dataset already exists: ${datasetName}`)
      fs.renameSync(this.datasetDir(datasetName), target)
      try { fs.unlinkSync(path.join(target, 'data.json.lock')) } catch { /* lock moved or absent */ }
      metadata.deletedAt = Date.now()
      metadata.updatedAt = Date.now()
      writeJson(path.join(target, 'data.json'), metadata)
      return metadata
    })
  }

  restore(name) {
    const datasetName = normalizeName(name)
    const target = path.join(this.root, '.deleted', datasetName)
    if (!fs.existsSync(target)) throw new Error(`deleted dataset not found: ${datasetName}`)
    return withFileLock(path.join(target, 'data.json'), () => {
      if (fs.existsSync(this.datasetDir(datasetName))) throw new Error(`dataset already exists: ${datasetName}`)
      fs.renameSync(target, this.datasetDir(datasetName))
      try { fs.unlinkSync(path.join(this.datasetDir(datasetName), 'data.json.lock')) } catch { /* lock moved or absent */ }
      const metadata = this.read(datasetName)
      if (metadata !== undefined) {
        delete metadata.deletedAt
        metadata.updatedAt = Date.now()
        writeJson(this.metadataPath(datasetName), metadata)
      }
      return metadata
    })
  }

  listDeleted() {
    const root = path.join(this.root, '.deleted')
    let entries
    try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return [] }
    return entries
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => readJson(path.join(root, entry.name, 'data.json')))
      .filter(Boolean)
  }

  compare(name, fromVersion, toVersion) {
    const metadata = this.read(name)
    if (metadata === undefined) throw new Error(`unknown dataset: ${name}`)
    const load = id => {
      const item = metadata.versions.find(version => version.id === id)
      if (item === undefined) throw new Error(`unknown dataset version: ${id}`)
      const dir = this.entryPath(metadata.datasetName, metadata, id)
      const file = path.join(dir, 'dataset-catalog.json')
      if (!fs.existsSync(file)) return undefined
      try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined }
    }
    const from = load(fromVersion)
    const to = load(toVersion)
    if (from === undefined || to === undefined) {
      return { fromVersion, toVersion, comparable: false, note: 'dataset-catalog.json missing or not JSON' }
    }
    return { fromVersion, toVersion, comparable: true, ...diffJson(from, to) }
  }

  datasetSize(name) {
    let total = 0
    const walk = current => {
      let entries
      try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (entry.name === '.deleted') continue
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.isFile()) { try { total += fs.statSync(full).size } catch { /* ignore */ } }
      }
    }
    walk(this.datasetDir(name))
    return total
  }

  validateQuality(metadata, catalog, bytes = 0) {
    const quality = metadata.quality
    if (quality === undefined || quality === null) return []
    const errors = []
    if (typeof quality.minRows === 'number') {
      if (!Array.isArray(catalog)) errors.push('dataset-catalog.json must be an array for minRows')
      else if (catalog.length < quality.minRows) errors.push(`dataset-catalog.json has ${catalog.length} rows, minimum ${quality.minRows}`)
    }
    if (Array.isArray(quality.requiredFields) && quality.requiredFields.length > 0) {
      const check = (row, where) => {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) { errors.push(`${where} must be an object`); return }
        for (const field of quality.requiredFields) if (!(field in row)) errors.push(`${where} is missing ${field}`)
      }
      if (Array.isArray(catalog)) catalog.forEach((row, index) => check(row, `row[${index}]`))
      else check(catalog, 'row')
    }
    if (typeof quality.maxBytes === 'number' && bytes > quality.maxBytes) {
      errors.push(`dataset-catalog.json is ${bytes} bytes, maximum ${quality.maxBytes}`)
    }
    if (typeof quality.maxFreshDays === 'number') {
      const fresh = typeof metadata.fresh_date === 'string' ? Date.parse(metadata.fresh_date) : Number.NaN
      if (!Number.isFinite(fresh)) errors.push('fresh_date is required for maxFreshDays')
      else if (Date.now() - fresh > quality.maxFreshDays * 24 * 60 * 60 * 1000) errors.push(`fresh_date is older than ${quality.maxFreshDays} days`)
    }
    if (quality.schema !== undefined && quality.schema !== null) {
      errors.push(...validateSchema(catalog, quality.schema))
    }
    return errors
  }

  setQuality(name, quality) {
    return this.update(name, metadata => {
      if (quality === null || quality === undefined) { metadata.quality = null; return }
      if (typeof quality !== 'object' || Array.isArray(quality)) throw new Error('quality must be an object')
      const next = {}
      if (quality.schema !== undefined) {
        if (quality.schema !== null && (typeof quality.schema !== 'object' || Array.isArray(quality.schema))) throw new Error('schema must be a JSON Schema object')
        next.schema = quality.schema ?? null
      }
      if (quality.requiredFields !== undefined) {
        if (!Array.isArray(quality.requiredFields) || quality.requiredFields.some(field => typeof field !== 'string')) throw new Error('requiredFields must be a string array')
        next.requiredFields = [...quality.requiredFields]
      }
      if (quality.minRows !== undefined) {
        if (!Number.isInteger(quality.minRows) || quality.minRows < 0) throw new Error('minRows must be a non-negative integer')
        next.minRows = quality.minRows
      }
      if (quality.maxFreshDays !== undefined) {
        if (!Number.isInteger(quality.maxFreshDays) || quality.maxFreshDays < 0) throw new Error('maxFreshDays must be a non-negative integer')
        next.maxFreshDays = quality.maxFreshDays
      }
      if (quality.maxBytes !== undefined) {
        if (!Number.isInteger(quality.maxBytes) || quality.maxBytes < 0) throw new Error('maxBytes must be a non-negative integer')
        next.maxBytes = quality.maxBytes
      }
      metadata.quality = next
    })
  }

  validateVersion(name, version) {
    const metadata = this.read(name)
    if (metadata === undefined) throw new Error(`unknown dataset: ${name}`)
    const id = version ?? metadata.currentVersion
    const item = metadata.versions.find(entry => entry.id === id)
    if (item === undefined) throw new Error(`unknown dataset version: ${id}`)
    const dir = this.entryPath(name, metadata, id)
    const file = path.join(dir, 'dataset-catalog.json')
    if (!fs.existsSync(file)) return { version: id, ok: false, errors: ['dataset-catalog.json is missing'] }
    let catalog
    try { catalog = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return { version: id, ok: false, errors: ['dataset-catalog.json is not valid JSON'] } }
    const errors = this.validateQuality(metadata, catalog, fs.statSync(file).size)
    return { version: id, ok: errors.length === 0, errors }
  }

  manifest(name, version) {
    const metadata = this.read(name)
    if (metadata === undefined) throw new Error(`unknown dataset: ${name}`)
    const id = version ?? metadata.currentVersion
    if (id === null || id === undefined) return { datasetName: name, version: null, path: null, files: [] }
    const item = metadata.versions.find(entry => entry.id === id)
    if (item === undefined) throw new Error(`unknown dataset version: ${id}`)
    const dir = this.entryPath(name, metadata, id)
    if (typeof dir !== 'string' || !fs.existsSync(dir)) throw new Error(`dataset version is not available: ${id}`)
    const files = []
    const maxFiles = 100
    const maxBytes = 16 * 1024 * 1024
    const walk = (current, prefix) => {
      let entries
      try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (entry.name === 'audit') continue
        const full = path.join(current, entry.name)
        const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
        if (entry.isDirectory()) { walk(full, rel); continue }
        if (!entry.isFile() || files.length >= maxFiles) continue
        const size = fs.statSync(full).size
        if (size > maxBytes) { files.push({ path: rel, size, sha256: null, oversized: true }); continue }
        files.push({ path: rel, size, sha256: crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex') })
      }
    }
    walk(dir, '')
    files.sort((left, right) => left.path.localeCompare(right.path))
    return { datasetName: name, version: id, path: dir, files }
  }

  share(name, supervisorId) {
    return this.update(name, metadata => {
      const shared = Array.isArray(metadata.sharedWith) ? metadata.sharedWith : []
      metadata.sharedWith = shared.includes(supervisorId) ? shared : [...shared, supervisorId]
    })
  }

  unshare(name, supervisorId) {
    return this.update(name, metadata => {
      const shared = Array.isArray(metadata.sharedWith) ? metadata.sharedWith : []
      metadata.sharedWith = shared.filter(id => id !== supervisorId)
    })
  }

  rollback(supervisor, name, sessionId, fromVersion) {
    const config = this.supervisorConfig(supervisor)
    if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
    const metadata = this.update(name, data => {
      if (data.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (data.versions.some(item => item.kind === 'round' && item.status === 'draft')) throw new Error('a draft round is already open')
      const base = data.versions.find(item => item.id === fromVersion)
      if (base === undefined) throw new Error(`unknown dataset version: ${fromVersion}`)
      const plan = this.nextRoundPlan(data, fromVersion)
      const dir = this.versionPath(data.datasetName, plan.id)
      mkdirp(dir, 0o755)
      const baseDir = this.entryPath(data.datasetName, data, base.id)
      if (baseDir !== undefined && fs.existsSync(baseDir)) {
        fs.cpSync(baseDir, dir, { recursive: true, filter: source => !source.split(path.sep).includes('audit') })
      }
      data.versions.push({
        id: plan.id, kind: 'round', major: plan.major, round: plan.round,
        status: 'draft', createdAt: Date.now(), createdBy: sessionId,
        submittedAt: null, auditedAt: null, auditedBy: null, audit: null, audits: [],
        archived: false, archivePath: null, fresh_date: data.fresh_date,
      })
      data.activeRound = plan.id
      data.status = 'draft'
    })
    const draft = metadata.versions.find(item => item.kind === 'round' && item.status === 'draft')
    this.submitWrite(supervisor, name, sessionId)
    return { version: draft.id, from: fromVersion }
  }

  update(name, mutate) {
    const datasetName = normalizeName(name)
    return withFileLock(this.metadataPath(datasetName), () => {
      const metadata = this.read(datasetName)
      if (metadata === undefined) throw new Error(`unknown dataset: ${datasetName}`)
      this.migrateLocked(metadata)
      mutate(metadata)
      metadata.updatedAt = Date.now()
      writeJson(this.metadataPath(datasetName), metadata)
      return metadata
    })
  }

  /** Path of one version id, following an archived round to its archive directory. */
  entryPath(name, metadata, versionId) {
    const item = metadata?.versions?.find(version => version.id === versionId)
    if (item === undefined) return undefined
    if (item.archived === true && typeof item.archivePath === 'string') return path.join(this.datasetDir(name), item.archivePath)
    return this.versionPath(name, versionId)
  }
  resolveVersionPath(name, versionId) {
    const metadata = this.read(name)
    return metadata === undefined ? undefined : this.entryPath(name, metadata, versionId)
  }
  currentPath(name) {
    const metadata = this.read(name)
    if (metadata?.currentVersion === null || metadata?.currentVersion === undefined) return undefined
    return this.entryPath(name, metadata, metadata.currentVersion)
  }
  pendingPath(name) {
    const metadata = this.read(name)
    if (metadata?.activeRound === null || metadata?.activeRound === undefined) return undefined
    return this.entryPath(name, metadata, metadata.activeRound)
  }

  nextRoundPlan(metadata, fromVersion) {
    const roundsOf = major => metadata.versions.filter(item => item.kind === 'round' && item.major === major)
    const maxRound = major => roundsOf(major).reduce((max, item) => Math.max(max, Number(item.round) || 0), 0)
    const maxMajor = metadata.versions.reduce((max, item) => {
      if (item.kind !== 'major' && item.kind !== 'round') return max
      return Math.max(max, Number(String(item.major ?? item.id).slice(1)) || 0)
    }, 0)
    const nextMajor = () => `v${maxMajor + 1}`
    const publishedMajors = new Set(metadata.versions.filter(item => item.kind === 'major').map(item => item.id))
    if (fromVersion !== undefined) {
      const found = metadata.versions.find(item => item.id === fromVersion)
      if (found !== undefined) {
        if (found.kind === 'major') {
          const major = nextMajor()
          return { id: `${major}.1`, major, round: 1, baseId: found.id }
        }
        const major = found.major
        if (publishedMajors.has(major)) {
          const next = nextMajor()
          return { id: `${next}.1`, major: next, round: 1, baseId: found.id }
        }
        const round = maxRound(major) + 1
        return { id: `${major}.${round}`, major, round, baseId: found.id }
      }
      // An unknown base starts an empty version on the next available line.
    }
    if (metadata.activeRound !== null && metadata.activeRound !== undefined) {
      const last = metadata.versions.find(item => item.id === metadata.activeRound)
      const major = last?.major ?? majorOfId(metadata.activeRound)
      if (!publishedMajors.has(major)) {
        const round = maxRound(major) + 1
        return { id: `${major}.${round}`, major, round, baseId: metadata.activeRound }
      }
    }
    if (metadata.currentVersion !== null && metadata.currentVersion !== undefined) {
      const major = nextMajor()
      return { id: `${major}.1`, major, round: 1, baseId: metadata.currentVersion }
    }
    return { id: 'v1.1', major: 'v1', round: 1, baseId: undefined }
  }

  beginWrite(supervisor, name, sessionId, fromVersion = undefined) {
    const config = this.supervisorConfig(supervisor)
    if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
    const metadata = this.update(name, data => {
      if (data.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      const existingDraft = data.versions.find(item => item.kind === 'round' && (item.status === 'draft' || item.status === 'changes_requested'))
      if (existingDraft !== undefined) return
      const plan = this.nextRoundPlan(data, fromVersion)
      const dir = this.versionPath(data.datasetName, plan.id)
      mkdirp(dir, 0o755)
      const base = plan.baseId === undefined ? undefined : data.versions.find(item => item.id === plan.baseId)
      if (base !== undefined) {
        const baseDir = this.entryPath(data.datasetName, data, base.id)
        if (baseDir !== undefined && fs.existsSync(baseDir)) {
          // A new round carries the content only; audit evidence stays with its round.
          fs.cpSync(baseDir, dir, { recursive: true, filter: source => !source.split(path.sep).includes('audit') })
        }
      }
      data.versions.push({
        id: plan.id, kind: 'round', major: plan.major, round: plan.round,
        status: 'draft', createdAt: Date.now(), createdBy: sessionId,
        submittedAt: null, auditedAt: null, auditedBy: null, audit: null, audits: [],
        archived: false, archivePath: null, fresh_date: data.fresh_date,
      })
      data.activeRound = plan.id
      data.status = 'draft'
    })
    const draft = metadata.versions.find(item => item.kind === 'round' && (item.status === 'draft' || item.status === 'changes_requested'))
    if (draft === undefined) throw new Error('no draft version available')
    return this.versionPath(metadata.datasetName, draft.id)
  }

  /** Copy an approved round's content into `versions/<major>/` and archive its rounds. */
  publishRound(metadata, round) {
    const major = round.major
    const roundDir = this.versionPath(metadata.datasetName, round.id)
    const majorDir = this.versionPath(metadata.datasetName, major)
    if (fs.existsSync(majorDir)) fs.rmSync(majorDir, { recursive: true, force: true })
    mkdirp(majorDir, 0o755)
    if (fs.existsSync(roundDir)) {
      const auditDir = path.join(roundDir, 'audit')
      // Publish the whole content snapshot, not just the well-known files.
      // Audit evidence stays with its archived round, and a legacy spec is
      // republished under the new name.
      fs.cpSync(roundDir, majorDir, {
        recursive: true,
        filter: source => !source.startsWith(auditDir) && path.basename(source) !== LEGACY_SPEC_FILE,
      })
    }
    const legacySpec = path.join(roundDir, LEGACY_SPEC_FILE)
    if (!fs.existsSync(path.join(majorDir, 'dataset-spec.md')) && fs.existsSync(legacySpec)) {
      fs.copyFileSync(legacySpec, path.join(majorDir, 'dataset-spec.md'))
    }
    round.status = 'approved'
    round.approvedAt = Date.now()
    const majorEntry = metadata.versions.find(item => item.kind === 'major' && item.id === major)
    if (majorEntry === undefined) {
      metadata.versions.push({
        id: major, kind: 'major', major, status: 'published',
        publishedAt: Date.now(), publishedFrom: round.id,
        archived: false, archivePath: null,
      })
    } else {
      majorEntry.status = 'published'
      majorEntry.publishedFrom = round.id
      majorEntry.publishedAt = Date.now()
    }
    this.archiveRounds(metadata, major)
    metadata.currentVersion = major
    metadata.activeRound = null
    metadata.status = 'published'
  }

  /** Move every round of one published major into `archive/<major>/`. */
  archiveRounds(metadata, major) {
    const rounds = metadata.versions.filter(item => item.kind === 'round' && item.major === major && item.archived !== true)
    const archiveDir = this.archiveDir(metadata.datasetName, major)
    if (rounds.length > 0) mkdirp(archiveDir, 0o755)
    for (const round of rounds) {
      const from = this.versionPath(metadata.datasetName, round.id)
      const to = path.join(archiveDir, round.id)
      if (fs.existsSync(from)) {
        try { fs.renameSync(from, to) } catch { fs.cpSync(from, to, { recursive: true }); fs.rmSync(from, { recursive: true, force: true }) }
      }
      round.archived = true
      round.archivePath = ['archive', major, round.id].join('/')
    }
    const majorEntry = metadata.versions.find(item => item.kind === 'major' && item.id === major)
    if (majorEntry !== undefined) majorEntry.archivePath = ['archive', major].join('/')
    this.pruneArchives(metadata)
  }

  /** Drop archived majors beyond `archiveRetention`, keeping their metadata as pruned. */
  pruneArchives(metadata) {
    if (this.archiveRetention <= 0) return
    const majors = metadata.versions
      .filter(item => item.kind === 'major' && item.archived === false && typeof item.archivePath === 'string')
      .map(item => ({ id: item.id, number: Number(String(item.id).slice(1)) || 0 }))
      .sort((left, right) => right.number - left.number)
    if (majors.length <= this.archiveRetention) return
    for (const item of majors.slice(this.archiveRetention)) {
      fs.rmSync(path.join(this.datasetDir(metadata.datasetName), 'archive', item.id), { recursive: true, force: true })
      const majorEntry = metadata.versions.find(version => version.kind === 'major' && version.id === item.id)
      if (majorEntry !== undefined) { majorEntry.pruned = true; majorEntry.archivePath = null }
      for (const round of metadata.versions) {
        if (round.kind === 'round' && round.major === item.id && round.archived === true) {
          round.pruned = true
          round.archivePath = null
        }
      }
    }
  }

  submitWrite(supervisor, name, sessionId) {
    const config = this.supervisorConfig(supervisor)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      if (config.writerSessionId !== sessionId) throw new Error('session is not the designated data writer')
      const draft = metadata.versions.find(item => item.kind === 'round' && (item.status === 'draft' || item.status === 'changes_requested'))
      if (draft === undefined) throw new Error('no draft version to submit')
      draft.audits = []
      draft.audit = null
      draft.auditedAt = null
      draft.auditedBy = null
      const catalogPath = path.join(this.versionPath(metadata.datasetName, draft.id), 'dataset-catalog.json')
      if (fs.existsSync(catalogPath)) {
        let catalog
        try { catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) } catch { throw new Error('dataset quality check failed: dataset-catalog.json is not valid JSON') }
        let catalogBytes = 0
        try { catalogBytes = fs.statSync(catalogPath).size } catch { /* ignore */ }
        const errors = this.validateQuality(metadata, catalog, catalogBytes)
        if (errors.length > 0) throw new Error(`dataset quality check failed: ${errors.join('; ')}`)
      } else if (metadata.quality !== undefined && metadata.quality !== null) {
        throw new Error('dataset quality check failed: dataset-catalog.json is missing')
      }
      draft.submittedAt = Date.now()
      if (config.auditorSessionIds.length === 0) {
        this.publishRound(metadata, draft)
      } else {
        draft.status = 'pending_audit'
        metadata.status = 'pending_audit'
      }
    })
  }

  auditWrite(supervisor, name, version, decision, sessionId, review = {}) {
    const config = this.supervisorConfig(supervisor)
    if (!config.auditorSessionIds.includes(sessionId)) throw new Error('session is not the designated data auditor')
    const summary = typeof review?.summary === 'string' ? review.summary.trim() : ''
    if (summary.length > 2000) throw new Error('audit summary must be at most 2000 characters')
    const evidence = this.normalizeEvidence(review?.evidence)
    return this.update(name, metadata => {
      if (metadata.owner !== supervisor) throw new Error('dataset is not owned by this supervisor')
      const round = metadata.versions.find(candidate => candidate.kind === 'round' && candidate.id === version)
      if (round === undefined || round.status !== 'pending_audit') throw new Error('version is not pending audit')
      const audits = Array.isArray(round.audits) ? round.audits : (round.audit ? [round.audit] : [])
      if (audits.some(item => item.auditorSessionId === sessionId)) throw new Error('auditor already decided this round')
      this.verifyEvidence(metadata.datasetName, round, sessionId, evidence)
      const decidedAt = Date.now()
      const record = {
        auditorSessionId: sessionId,
        decision,
        summary: summary.length > 0 ? summary : null,
        evidence,
        decidedAt,
      }
      round.audits = [...audits, record]
      round.audit = record
      round.auditedAt = decidedAt
      round.auditedBy = sessionId
      if (decision === 'request_changes') {
        round.status = 'changes_requested'
        metadata.activeRound = round.id
        metadata.status = 'changes_requested'
        return
      }
      const outcome = this.auditOutcome(round, config)
      if (outcome === 'approved') {
        this.publishRound(metadata, round)
      } else if (outcome === 'rejected') {
        round.status = 'rejected'
        metadata.activeRound = round.id
        metadata.status = metadata.currentVersion !== null && metadata.currentVersion !== undefined ? 'published' : 'draft'
      }
    })
  }

  /** Aggregate one round's per-auditor decisions under the configured policy. */
  auditOutcome(round, config) {
    const auditorIds = config.auditorSessionIds
    const total = auditorIds.length
    if (total === 0) return 'pending'
    const audits = Array.isArray(round.audits) ? round.audits : (round.audit ? [round.audit] : [])
    const approved = audits.filter(item => item.decision === 'approve' && auditorIds.includes(item.auditorSessionId)).length
    const rejected = audits.filter(item => item.decision === 'reject' && auditorIds.includes(item.auditorSessionId)).length
    if (config.auditPolicy === 'any') {
      if (approved > 0) return 'approved'
      if (rejected >= total) return 'rejected'
      return 'pending'
    }
    if (config.auditPolicy === 'majority') {
      const needed = Math.floor(total / 2) + 1
      if (approved >= needed) return 'approved'
      if (rejected >= needed) return 'rejected'
      if (approved + rejected === total) return approved > rejected ? 'approved' : 'rejected'
      return 'pending'
    }
    if (rejected > 0) return 'rejected'
    if (approved >= total) return 'approved'
    return 'pending'
  }

  /** Validate the auditor evidence list; each entry is a relative path plus its sha256. */
  normalizeEvidence(value) {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new Error('audit evidence must be an array')
    if (value.length > 20) throw new Error('audit evidence must have at most 20 entries')
    return value.map(entry => {
      const evidencePath = typeof entry?.path === 'string' ? entry.path.trim() : ''
      const sha256 = typeof entry?.sha256 === 'string' ? entry.sha256.trim().toLowerCase() : ''
      if (evidencePath.length === 0) throw new Error('audit evidence path is required')
      if (evidencePath.length > 200) throw new Error('audit evidence path must be at most 200 characters')
      const segments = evidencePath.split('/')
      if (evidencePath.startsWith('/') || evidencePath.includes('\\')) throw new Error('audit evidence path must be a relative slash-separated path')
      if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
        throw new Error('audit evidence path must not contain empty or relative segments')
      }
      if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('audit evidence sha256 must be 64 hexadecimal characters')
      return { path: evidencePath, sha256 }
    })
  }

  /** Directory of a round, following its archive location when published. */
  roundDirOf(datasetName, round) {
    if (round.archived === true && typeof round.archivePath === 'string') return path.join(this.datasetDir(datasetName), round.archivePath)
    return this.versionPath(datasetName, round.id)
  }

  /** Ensure each evidence file lives under the auditor directory and matches its hash. */
  verifyEvidence(datasetName, round, auditorSessionId, evidence) {
    if (evidence.length === 0) return
    const root = path.resolve(path.join(this.roundDirOf(datasetName, round), 'audit', auditorSessionId))
    for (const item of evidence) {
      const target = path.resolve(root, item.path)
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
        throw new Error(`audit evidence escapes the auditor directory: ${item.path}`)
      }
      let bytes
      try { bytes = fs.readFileSync(target) } catch { throw new Error(`audit evidence file is missing: ${item.path}`) }
      const digest = crypto.createHash('sha256').update(bytes).digest('hex')
      if (digest !== item.sha256) throw new Error(`audit evidence hash mismatch: ${item.path}`)
    }
  }

  /** Re-verify every recorded evidence hash of one round, including archived rounds. */
  verifyRoundEvidence(datasetName, round) {
    const audits = Array.isArray(round.audits) ? round.audits : (round.audit ? [round.audit] : [])
    const results = []
    for (const audit of audits) {
      const base = path.resolve(path.join(this.roundDirOf(datasetName, round), 'audit', audit.auditorSessionId))
      for (const item of audit.evidence ?? []) {
        const target = path.resolve(base, item.path)
        if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
          results.push({ auditorSessionId: audit.auditorSessionId, path: item.path, ok: false, reason: 'escaped' })
          continue
        }
        let bytes
        try { bytes = fs.readFileSync(target) } catch {
          results.push({ auditorSessionId: audit.auditorSessionId, path: item.path, ok: false, reason: 'missing' })
          continue
        }
        const digest = crypto.createHash('sha256').update(bytes).digest('hex')
        const ok = digest === item.sha256
        results.push({ auditorSessionId: audit.auditorSessionId, path: item.path, ok, ...(ok ? {} : { reason: 'hash-mismatch' }) })
      }
    }
    return results
  }

  setStatus(name, status) {
    if (!DATASET_STATUS.has(status)) throw new Error('invalid dataset status')
    return this.update(name, metadata => { metadata.status = status })
  }

  /** Rounds of one dataset, optionally filtered to a major, newest first. */
  history(name, major = undefined) {
    const metadata = this.read(name)
    if (metadata === undefined) return []
    return metadata.versions
      .filter(item => item.kind === 'round' && (major === undefined || item.major === major))
      .sort((left, right) => (Number(right.round) || 0) - (Number(left.round) || 0))
  }
}
