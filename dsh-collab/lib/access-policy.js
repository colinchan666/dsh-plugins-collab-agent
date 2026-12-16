/** Delivery and shared-root access policy for the collaboration guard. */
import path from 'node:path'

import { canonicalPath } from './layout.js'

export function createAccessPolicy({
  sharedRoot, dataStore, relationships, sessionId, selfWorkdir, layoutWorkdir, tasks, requests, isSupervisorSession, isManagedWorker,
  sharedDataPaths = [],
}) {
  const comparablePath = value => {
    const resolved = path.resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  const pathInside = (candidate, root) => {
    const resolvedCandidate = comparablePath(candidate)
    const resolvedRoot = comparablePath(root)
    return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(`${resolvedRoot}${path.sep}`)
  }
  const canonicalSharedRoot = canonicalPath(sharedRoot)
  const parseShared = (resolved) => {
    if (!pathInside(resolved, canonicalSharedRoot)) return undefined
    const relative = path.relative(canonicalSharedRoot, resolved).split(path.sep).filter(Boolean)
    if (relative.length < 2) return undefined
    const taskId = relative[0]
    if (relative[1] === 'artifacts') return { taskId, section: 'artifacts' }
    if (relative[1] === 'audit' && relative.length >= 3) return { taskId, section: 'audit', ownerSessionId: relative[2] }
    return undefined
  }
  // Configured shared-root directories (the plugin's `sharedDataPaths`). They are
  // read-only for supervisors, data writers and data auditors of any supervisor;
  // no collaboration session may write them.
  const configuredSharedDataPaths = Array.isArray(sharedDataPaths)
    ? sharedDataPaths.filter(entry => typeof entry === 'string' && entry.length > 0)
    : []
  const hasAnyOffer = (id) => relationships?.hasOffer?.(id) === true || relationships?.hasAuditOffer?.(id) === true
  const sharedDataPathAccessFor = (candidate, write) => {
    if (write === true) return false
    if (configuredSharedDataPaths.length === 0) return false
    if (!isSupervisorSession(sessionId)
      && isManagedWorker(sessionId) !== true
      && hasAnyOffer(sessionId) !== true
      && dataStore?.isWriterOrAuditor?.(sessionId) !== true) return false
    const resolved = canonicalPath(path.resolve(selfWorkdir, candidate))
    if (!pathInside(resolved, canonicalSharedRoot)) return false
    const relative = path.relative(canonicalSharedRoot, resolved).split(path.sep).filter(Boolean).join('/')
    return configuredSharedDataPaths.some(entry => relative === entry || relative.startsWith(`${entry}/`))
  }
  const dataAccessFor = (candidate, write) => {
    if (dataStore === undefined || typeof candidate !== 'string' || candidate.length === 0) return false
    const resolved = canonicalPath(path.resolve(selfWorkdir, candidate))
    const dataRoot = canonicalPath(path.join(sharedRoot, 'data'))
    if (!pathInside(resolved, dataRoot)) return false
    const relative = path.relative(dataRoot, resolved).split(path.sep).filter(Boolean)
    if (relative.length < 1) return false
    const dataset = dataStore.read(relative[0])
    if (dataset === undefined) return false
    if (dataset.owner === sessionId) return true
    const config = dataStore.supervisorConfig(dataset.owner)
    const isWriter = config.writerSessionId === sessionId
    const auditorIds = Array.isArray(config.auditorSessionIds)
      ? config.auditorSessionIds
      : (typeof config.auditorSessionId === 'string' ? [config.auditorSessionId] : [])
    const isAuditor = auditorIds.includes(sessionId)
    const section = relative[1]
    // Published rounds are cold evidence: every role reads them, none writes them.
    if (section === 'archive') {
      if (write === true) return false
      return isWriter || isAuditor
    }
    if (section !== 'versions' || relative.length < 3) return false
    const versionId = relative[2]
    const inAudit = relative[3] === 'audit'
    const version = dataset.versions?.find(item => item.id === versionId)
    const round = version?.kind === 'round' ? version : undefined
    if (write === true) {
      // The writer owns the round content while it is a draft; the auditor owns
      // only the round's audit directory while it is pending audit.
      if (isWriter) return round !== undefined && (round.status === 'draft' || round.status === 'changes_requested') && !inAudit
      if (isAuditor) return round !== undefined && round.status === 'pending_audit' && inAudit && relative[4] === sessionId
      return false
    }
    if (isWriter || isAuditor) return true
    if (inAudit) return false
    if (versionId !== dataset.currentVersion) return false
    const offered = relationships?.listForWorker?.(sessionId)?.some(item => item.supervisor === dataset.owner && item.offer === true) === true
    if (offered) return true
    const sharedWith = Array.isArray(dataset.sharedWith) ? dataset.sharedWith : []
    return sharedWith.length > 0
      && relationships?.listForWorker?.(sessionId)?.some(item => item.offer === true && sharedWith.includes(item.supervisor)) === true
  }
  const deliveryAccessFor = (candidate, write) => {
    if (typeof candidate !== 'string' || candidate.length === 0) return false
    if (['/dev/null', '/dev/stdout', '/dev/stderr'].includes(candidate)) return true
    const resolved = canonicalPath(path.resolve(selfWorkdir, candidate))
    const shared = parseShared(resolved)
    if (shared === undefined) return false
    const task = tasks.task(shared.taskId)
    if (task === undefined) return false
    if (shared.section === 'audit') {
      if (isSupervisorSession(sessionId)) return task.supervisor === sessionId && write !== true
      if (write) {
        return shared.ownerSessionId === sessionId && tasks.listForWorker(sessionId).some(subtask => (
          subtask.taskId === shared.taskId && subtask.kind === 'audit' && (subtask.status === 'open' || subtask.status === 'accepted')
        ))
      }
      return tasks.listForWorker(sessionId).some(subtask => subtask.taskId === shared.taskId)
    }
    if (isSupervisorSession(sessionId)) return task.supervisor === sessionId && write !== true
    if (isManagedWorker(sessionId)) {
      if (write && task.status !== 'open') return false
      return tasks.listForWorker(sessionId).some(subtask => (
        subtask.taskId === shared.taskId && subtask.supervisor === task.supervisor
      ))
    }
    if (write) return false
    return requests.listForRequester(sessionId).some(request => (
      request.taskId === shared.taskId
      && (request.status === 'delivered' || (request.status === 'accepted' && request.delivery !== null))
      && task.requestId === request.id
      && request.delivery !== null
    ))
  }
  const sharedAccessDenied = (candidates, write) => {
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate.length === 0) continue
      const lexical = path.resolve(selfWorkdir, candidate)
      const resolved = canonicalPath(lexical)
      if (!pathInside(lexical, sharedRoot) && !pathInside(resolved, canonicalSharedRoot)) continue
      if (pathInside(lexical, sharedRoot) && !pathInside(resolved, canonicalSharedRoot)) return { path: lexical }
      if (dataAccessFor(candidate, write)) continue
      if (sharedDataPathAccessFor(candidate, write)) continue
      if (deliveryAccessFor(candidate, write)) continue
      return { path: lexical }
    }
    return undefined
  }
  const managedWriteAllowed = (candidate) => {
    if (!isManagedWorker(sessionId)) return true
    if (typeof candidate !== 'string' || candidate.length === 0) return false
    const resolved = canonicalPath(path.resolve(selfWorkdir, candidate))
    if (dataAccessFor(candidate, true)) return true
    if (deliveryAccessFor(candidate, true)) return true
    for (const own of [path.join(layoutWorkdir ?? selfWorkdir, 'private'), path.join(layoutWorkdir ?? selfWorkdir, 'comm')]) {
      if (pathInside(resolved, canonicalPath(own))) return true
    }
    return false
  }
  const allowedDeliveryPaths = (candidates, write) => candidates.filter(candidate => !deliveryAccessFor(candidate, write))
  return { deliveryAccessFor, dataAccessFor, sharedAccessDenied, managedWriteAllowed, allowedDeliveryPaths }
}
