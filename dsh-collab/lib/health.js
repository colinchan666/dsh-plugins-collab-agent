/** Pure read-only collaboration health projection used by collab_doctor. */
export function collectHealth({
  sessionId, registryEntries, relationships, grants, tasks, requests, auditEntries, isSupervisor,
  sessions = [], selfSession = undefined, now = Date.now(), mount = undefined, packageInfo = undefined,
  data = undefined, runtime = undefined, sandbox = [],
}) {
  const presetOf = id => registryEntries.find(entry => entry.sessionId === id)?.preset
  const invalidRelationships = relationships.filter(relationship => (
    presetOf(relationship.worker) !== 'collab'
    || presetOf(relationship.supervisor) !== 'supervisor'
  ))
  const invalidGrants = grants.filter(grant => (
    (presetOf(grant.from) !== undefined && presetOf(grant.from) !== 'collab' && presetOf(grant.from) !== 'supervisor')
    || (presetOf(grant.to) !== undefined && presetOf(grant.to) !== 'collab' && presetOf(grant.to) !== 'supervisor')
  ))
  const tasksForSelf = isSupervisor ? tasks : []
  const requestsForSelf = requests.filter(request => request.supervisor === sessionId || request.requester === sessionId)
  const blankSessions = sessions.filter(session => session.blank === true)
  const staleAfterMs = 7 * 24 * 60 * 60 * 1000
  const updatedOf = id => registryEntries.find(entry => entry.sessionId === id)?.updatedAt
  const staleBlankSessions = blankSessions
    .filter(session => {
      const updated = updatedOf(session.sessionId)
      return typeof updated === 'number' && now - updated > staleAfterMs
    })
    .map(session => session.sessionId)
  return {
    sessionId,
    ...(mount === undefined ? {} : { mount }),
    ...(packageInfo === undefined ? {} : { package: packageInfo }),
    ...(data === undefined ? {} : { data }),
    ...(runtime === undefined ? {} : { runtime }),
    sandbox: { missingRoots: sandbox },
    preset: selfSession === undefined ? null : {
      sessionId: selfSession.sessionId,
      preset: selfSession.preset ?? null,
      metadataReady: selfSession.metadataReady === true,
      missing: selfSession.missing === true,
      blank: selfSession.blank === true,
    },
    ghosts: {
      blank: blankSessions.length,
      staleBlank: staleBlankSessions.length,
      staleBlankSessions,
    },
    registry: registryEntries.length,
    relationships: relationships.length,
    invalidRelationships: invalidRelationships.length,
    grants: grants.length,
    invalidGrants: invalidGrants.length,
    tasks: tasksForSelf.length,
    activeTasks: tasksForSelf.filter(task => task.status === 'open').length,
    requests: requestsForSelf.length,
    activeRequests: requestsForSelf.filter(request => request.status === 'accepted').length,
    auditEntries,
  }
}
