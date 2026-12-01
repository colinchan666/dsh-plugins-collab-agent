/** Canonical session metadata projection. */
export function createSessionDirectory({
  registry,
  sessions,
  sessionTitle,
  sessionQuery,
  archivedSessionIds,
  agentPresets,
  agents,
  isCollabPreset = preset => preset === 'collab' || preset === 'supervisor',
  onPrune = () => {},
}) {
  const metadata = new Map()
  let hydrateInFlight = null
  let ready = false
  let version = 0

  const cached = id => metadata.get(id)
  const bounded = (promise, timeoutMs = 1500) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(undefined), timeoutMs))])
  const view = entry => {
    const meta = cached(entry.sessionId) ?? {}
    const live = sessions?.get?.(entry.sessionId)
    const liveTitle = live === undefined ? undefined : sessionTitle?.get?.(live)?.title
    return {
      sessionId: entry.sessionId,
      title: meta.title ?? (typeof liveTitle === 'string' && liveTitle.length > 0 ? liveTitle : null),
      preset: meta.preset ?? null,
      metadataReady: meta.presetLoaded === true,
      archived: entry.archived === true || archivedSessionIds?.()?.has(entry.sessionId) === true,
      online: agents?.get?.(entry.sessionId) !== undefined,
      workspace: entry.originalCwd ?? null,
    }
  }

  return {
    get: id => {
      const entry = registry.get(id)
      return entry === undefined ? undefined : view(entry)
    },
    getMany: ids => new Map(ids.map(id => [id, registry.get(id)])
      .filter(([, entry]) => entry !== undefined)
      .map(([id, entry]) => [id, view(entry)])),
    list: () => registry.list().map(view),
    isReady: () => ready,
    getVersion: () => version,
    updateTitle: (sessionId, title, seq) => {
      if (typeof title !== 'string' || title.length === 0) return
      const current = cached(sessionId) ?? {}
      if (typeof seq === 'number' && typeof current.titleSeq === 'number' && seq < current.titleSeq) return
      metadata.set(sessionId, { ...current, title, titleSeq: typeof seq === 'number' ? seq : current.titleSeq })
      version += 1
    },
    updatePreset: (sessionId, preset) => {
      if (typeof preset !== 'string' || preset.length === 0) return
      metadata.set(sessionId, { ...(cached(sessionId) ?? {}), preset, presetLoaded: true })
      version += 1
    },
    prune: () => {
      const removed = []
      for (const entry of registry.list()) {
        const meta = cached(entry.sessionId)
        if (meta?.presetLoaded !== true || meta.preset === null) continue
        if (isCollabPreset(meta.preset)) continue
        removed.push(entry.sessionId)
      }
      registry.ignoreMany?.(removed)
      registry.removeMany?.(removed)
      for (const id of removed) metadata.delete(id)
      if (removed.length > 0) { version += 1; onPrune(removed) }
      return removed.length
    },
    async hydrate() {
      if (hydrateInFlight !== null) return hydrateInFlight
      hydrateInFlight = (async () => {
        const pending = registry.list().filter(entry => cached(entry.sessionId)?.presetLoaded !== true)
        for (let index = 0; index < pending.length; index += 8) {
          await Promise.all(pending.slice(index, index + 8).map(async entry => {
            const previous = cached(entry.sessionId) ?? {}
            try {
              const title = await bounded(sessionQuery?.readTitle?.(entry.sessionId), 10000)
              if (title?.title !== undefined) {
                previous.title = title.title
                if (typeof title.eventSeq === 'number') previous.titleSeq = title.eventSeq
              }
            } catch { /* best effort */ }
            if (typeof sessionQuery?.inspectSession === 'function') {
              try {
                const preset = await bounded(sessionQuery.inspectSession(
                  entry.sessionId,
                  session => agentPresets?.presetForSession?.(session) ?? session?.header?.agentPreset,
                ))
                if (preset !== undefined) {
                  previous.preset = preset
                  previous.presetLoaded = true
                }
              } catch { /* best effort */ }
            }
            metadata.set(entry.sessionId, previous)
          }))
        }
        if (!ready) { ready = true; version += 1 }
      })().finally(() => { hydrateInFlight = null })
      return hydrateInFlight
    },
  }
}
