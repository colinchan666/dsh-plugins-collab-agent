/**
 * Dataset catalog and ACL for the control plane.
 *
 * The registry never stores dataset bytes: it records who owns which published
 * dataset, under which namespace, and who may read it. The data gateway asks
 * this store for authorization.
 */
export class MemoryDatasetStore {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now
    this.datasets = new Map()
    this.acl = new Map()
  }

  async upsert(dataset) {
    const existing = this.datasets.get(dataset.datasetName)
    this.datasets.set(dataset.datasetName, {
      ...dataset,
      updatedAt: this.now(),
      deletedAt: undefined,
      createdAt: existing?.createdAt ?? this.now(),
    })
  }

  async get(datasetName) { return this.datasets.get(datasetName) }
  async remove(datasetName) {
    const dataset = this.datasets.get(datasetName)
    if (dataset !== undefined) dataset.deletedAt = this.now()
  }

  async setAcl(datasetName, subjectType, subjectId, role = 'read') {
    const key = `${subjectType}:${subjectId}:${role}`
    const entries = this.acl.get(datasetName) ?? new Set()
    entries.add(key)
    this.acl.set(datasetName, entries)
  }

  hasAcl(datasetName, subjectType, subjectId, role = 'read') {
    return this.acl.get(datasetName)?.has(`${subjectType}:${subjectId}:${role}`) === true
  }

  async listAll() {
    return [...this.datasets.values()]
  }

  async list({ namespace, sessionId } = {}) {
    return [...this.datasets.values()].filter(dataset =>
      dataset.deletedAt === undefined
      && (dataset.ownerSessionId === sessionId
        || (dataset.visibility === 'namespace' && dataset.namespace === namespace)
        || this.hasAcl(dataset.datasetName, 'namespace', namespace)
        || (sessionId !== undefined && this.hasAcl(dataset.datasetName, 'session', sessionId))))
  }

  async authorize({ datasetName, namespace, sessionId }) {
    const dataset = this.datasets.get(datasetName)
    if (dataset === undefined || dataset.deletedAt !== undefined) return { allow: false, reason: 'unknown dataset' }
    if (dataset.ownerSessionId === sessionId) return { allow: true, reason: 'owner' }
    if (dataset.visibility === 'namespace' && dataset.namespace === namespace) return { allow: true, reason: 'namespace' }
    if (this.hasAcl(datasetName, 'namespace', namespace)) return { allow: true, reason: 'namespace-acl' }
    if (sessionId !== undefined && this.hasAcl(datasetName, 'session', sessionId)) return { allow: true, reason: 'session-acl' }
    return { allow: false, reason: 'not shared with this namespace' }
  }
}

export class SqliteDatasetStore {
  constructor({ db, now = () => Date.now() }) {
    this.db = db
    this.now = now
    this.upsertStatement = db.prepare(`
      INSERT INTO datasets (dataset_name, namespace, owner_session_id, current_version, manifest_sha256, visibility, updated_at, deleted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT (dataset_name) DO UPDATE SET
        namespace = excluded.namespace,
        owner_session_id = excluded.owner_session_id,
        current_version = excluded.current_version,
        manifest_sha256 = excluded.manifest_sha256,
        visibility = excluded.visibility,
        updated_at = excluded.updated_at,
        deleted_at = NULL
    `)
    this.getStatement = db.prepare('SELECT * FROM datasets WHERE dataset_name = ?')
    this.listStatement = db.prepare('SELECT * FROM datasets')
    this.removeStatement = db.prepare('UPDATE datasets SET deleted_at = ? WHERE dataset_name = ?')
    this.aclStatement = db.prepare(`
      INSERT INTO dataset_acl (dataset_name, subject_type, subject_id, role) VALUES (?, ?, ?, ?)
      ON CONFLICT (dataset_name, subject_type, subject_id, role) DO NOTHING
    `)
    this.aclCheck = db.prepare(`
      SELECT 1 FROM dataset_acl WHERE dataset_name = ? AND subject_type = ? AND subject_id = ? AND role = 'read'
    `)
  }

  row(row) {
    if (row === undefined) return undefined
    return {
      datasetName: row.dataset_name,
      namespace: row.namespace,
      ownerSessionId: row.owner_session_id,
      currentVersion: row.current_version,
      manifestSha256: row.manifest_sha256,
      visibility: row.visibility,
      updatedAt: Number(row.updated_at),
      createdAt: Number(row.updated_at),
      deletedAt: row.deleted_at === null ? undefined : Number(row.deleted_at),
    }
  }

  async upsert(dataset) {
    this.upsertStatement.run(
      dataset.datasetName, dataset.namespace, dataset.ownerSessionId,
      dataset.currentVersion, dataset.manifestSha256 ?? null,
      dataset.visibility ?? 'namespace', this.now(),
    )
  }
  async get(datasetName) { return this.row(this.getStatement.get(datasetName)) }
  async remove(datasetName) { this.removeStatement.run(this.now(), datasetName) }
  async setAcl(datasetName, subjectType, subjectId, role = 'read') {
    this.aclStatement.run(datasetName, subjectType, subjectId, role)
  }
  hasAcl(datasetName, subjectType, subjectId) {
    return this.aclCheck.get(datasetName, subjectType, subjectId) !== undefined
  }
  async listAll() {
    return this.listStatement.all().map(row => this.row(row))
  }

  async list({ namespace, sessionId } = {}) {
    return this.listStatement.all()
      .map(row => this.row(row))
      .filter(dataset => dataset.deletedAt === undefined && (
        dataset.ownerSessionId === sessionId
        || (dataset.visibility === 'namespace' && dataset.namespace === namespace)
        || this.hasAcl(dataset.datasetName, 'namespace', namespace)
        || (sessionId !== undefined && this.hasAcl(dataset.datasetName, 'session', sessionId))))
  }
  async authorize({ datasetName, namespace, sessionId }) {
    const dataset = await this.get(datasetName)
    if (dataset === undefined || dataset.deletedAt !== undefined) return { allow: false, reason: 'unknown dataset' }
    if (dataset.ownerSessionId === sessionId) return { allow: true, reason: 'owner' }
    if (dataset.visibility === 'namespace' && dataset.namespace === namespace) return { allow: true, reason: 'namespace' }
    if (this.hasAcl(datasetName, 'namespace', namespace)) return { allow: true, reason: 'namespace-acl' }
    if (sessionId !== undefined && this.hasAcl(datasetName, 'session', sessionId)) return { allow: true, reason: 'session-acl' }
    return { allow: false, reason: 'not shared with this namespace' }
  }
}

export class PostgresDatasetStore {
  constructor({ pool, now = () => Date.now() }) {
    this.pool = pool
    this.now = now
  }

  row(row) {
    if (row === undefined) return undefined
    return {
      datasetName: row.dataset_name,
      namespace: row.namespace,
      ownerSessionId: row.owner_session_id,
      currentVersion: row.current_version,
      manifestSha256: row.manifest_sha256,
      visibility: row.visibility,
      updatedAt: Number(row.updated_at),
      createdAt: Number(row.updated_at),
      deletedAt: row.deleted_at === null ? undefined : Number(row.deleted_at),
    }
  }

  async upsert(dataset) {
    await this.pool.query(`
      INSERT INTO datasets (dataset_name, namespace, owner_session_id, current_version, manifest_sha256, visibility, updated_at, deleted_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)
      ON CONFLICT (dataset_name) DO UPDATE SET
        namespace = EXCLUDED.namespace,
        owner_session_id = EXCLUDED.owner_session_id,
        current_version = EXCLUDED.current_version,
        manifest_sha256 = EXCLUDED.manifest_sha256,
        visibility = EXCLUDED.visibility,
        updated_at = EXCLUDED.updated_at,
        deleted_at = NULL
    `, [dataset.datasetName, dataset.namespace, dataset.ownerSessionId, dataset.currentVersion,
        dataset.manifestSha256 ?? null, dataset.visibility ?? 'namespace', this.now()])
  }

  async get(datasetName) {
    const result = await this.pool.query('SELECT * FROM datasets WHERE dataset_name = $1', [datasetName])
    return this.row(result.rows[0])
  }

  async remove(datasetName) {
    await this.pool.query('UPDATE datasets SET deleted_at = $2 WHERE dataset_name = $1', [datasetName, this.now()])
  }

  async setAcl(datasetName, subjectType, subjectId, role = 'read') {
    await this.pool.query(`
      INSERT INTO dataset_acl (dataset_name, subject_type, subject_id, role) VALUES ($1, $2, $3, $4)
      ON CONFLICT (dataset_name, subject_type, subject_id, role) DO NOTHING
    `, [datasetName, subjectType, subjectId, role])
  }

  async hasAcl(datasetName, subjectType, subjectId) {
    const result = await this.pool.query(`
      SELECT 1 FROM dataset_acl WHERE dataset_name = $1 AND subject_type = $2 AND subject_id = $3 AND role = 'read'
    `, [datasetName, subjectType, subjectId])
    return result.rowCount > 0
  }

  async listAll() {
    const result = await this.pool.query('SELECT * FROM datasets')
    return result.rows.map(row => this.row(row))
  }

  async list({ namespace, sessionId } = {}) {
    const result = await this.pool.query('SELECT * FROM datasets')
    const datasets = result.rows.map(row => this.row(row)).filter(dataset => dataset.deletedAt === undefined)
    const visible = []
    for (const dataset of datasets) {
      if (dataset.ownerSessionId === sessionId
        || (dataset.visibility === 'namespace' && dataset.namespace === namespace)
        || await this.hasAcl(dataset.datasetName, 'namespace', namespace)
        || (sessionId !== undefined && await this.hasAcl(dataset.datasetName, 'session', sessionId))) {
        visible.push(dataset)
      }
    }
    return visible
  }

  async authorize({ datasetName, namespace, sessionId }) {
    const dataset = await this.get(datasetName)
    if (dataset === undefined || dataset.deletedAt !== undefined) return { allow: false, reason: 'unknown dataset' }
    if (dataset.ownerSessionId === sessionId) return { allow: true, reason: 'owner' }
    if (dataset.visibility === 'namespace' && dataset.namespace === namespace) return { allow: true, reason: 'namespace' }
    if (await this.hasAcl(datasetName, 'namespace', namespace)) return { allow: true, reason: 'namespace-acl' }
    if (sessionId !== undefined && await this.hasAcl(datasetName, 'session', sessionId)) return { allow: true, reason: 'session-acl' }
    return { allow: false, reason: 'not shared with this namespace' }
  }
}

export function createDatasetStore({ datasetStore, db, pool } = {}) {
  if (datasetStore !== undefined) return datasetStore
  if (pool !== undefined) return new PostgresDatasetStore({ pool })
  if (db !== undefined) return new SqliteDatasetStore({ db })
  return new MemoryDatasetStore()
}
