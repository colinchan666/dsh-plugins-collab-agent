/** Delivery and shared-root access policy for the collaboration guard. */
import path from 'node:path'

import { canonicalPath } from './layout.js'

export function createAccessPolicy({
  sharedRoot, dataStore, relationships, sessionId, selfWorkdir, layoutWorkdir, tasks, requests, isSupervisorSession, isManagedWorker,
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
    const isVersionDir = relative[1] === 'versions' && relative.length >= 3
    const versionId = isVersionDir ? relative[2] : undefined
    const version = versionId === undefined ? undefined : dataset.versions?.find(item => item.id === versionId)
    const isDraftOrPending = version !== undefined && (version.status === 'draft' || version.status === 'pending_audit')
    const isWriter = config.writerSessionId === sessionId
    const isAuditor = config.auditorSessionId === sessionId
    if (write === true) {
      if (!isWriter) return false
      return isVersionDir && isDraftOrPending
    }
    if (isWriter || isAuditor) return true
    if (!isVersionDir || versionId !== dataset.currentVersion) return false
    return relationships?.listForWorker?.(sessionId)?.some(item => item.supervisor === dataset.owner && item.offer === true) === true
  }
  const deliveryAccessFor = (candidate, write) => {
    if (typeof candidate !== 'string' || candidate.length === 0) return false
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
