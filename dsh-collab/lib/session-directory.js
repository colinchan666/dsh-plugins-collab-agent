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
  listSessions,
  projections,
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
      missing: meta.missing === true,
      blank: meta.blank === true,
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
        if (meta?.missing === true) { removed.push(entry.sessionId); continue }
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
        const pending = registry.list().filter(entry => {
          const meta = cached(entry.sessionId)
          if (meta?.presetLoaded !== true) return true
          if (meta.blank === true) return true
          // Re-check blankness until the projection is readable, so a session
          // whose first turn/start flips blank=false becomes visible again.
          if (meta.blankChecked !== true && (meta.preset === 'collab' || meta.preset === 'supervisor')) return true
          return false
        })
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
                const info = await bounded(sessionQuery.inspectSession(
                  entry.sessionId,
                  session => {
                    const preset = agentPresets?.presetForSession?.(session) ?? session?.header?.agentPreset
                    // blank is DSH's own sessionListMetadata projection: true until
                    // the first turn/start. The workspace browser hides blank
                    // sessions, so the collaboration lists must do the same.
                    let blank
                    try {
                      const snapshot = projections?.()?.snapshot?.(session, ['sessionListMetadata'])
                      const meta = snapshot?.values?.sessionListMetadata
                      if (meta !== undefined) blank = meta.blank === true
                    } catch { /* best effort */ }
                    return { preset, blank }
                  },
                ))
                if (info?.preset !== undefined) {
                  previous.preset = info.preset
                  previous.presetLoaded = true
                }
                if (typeof info?.blank === 'boolean') {
                  previous.blank = info.blank
                  previous.blankChecked = true
                }
              } catch { /* best effort */ }
            }
            // DSH 0.3's replacement for inspectSession: cold sessions expose
            // projections through an observation lease.
            if (previous.presetLoaded !== true && typeof sessionQuery?.observeSession === 'function') {
              let observation
              try {
                observation = await bounded(sessionQuery.observeSession(entry.sessionId), 10000)
                const values = observation?.projections?.values
                const preset = values?.agentPreset
                if (typeof preset === 'string') {
                  previous.preset = preset
                  previous.presetLoaded = true
                }
                const blank = values?.sessionListMetadata?.blank
                if (typeof blank === 'boolean') {
                  previous.blank = blank
                  previous.blankChecked = true
                }
              } catch { /* best effort */ } finally {
                try { observation?.[Symbol.dispose]?.() } catch { /* best effort */ }
              }
            }
            metadata.set(entry.sessionId, previous)
          }))
        }
        // A leftover workdir/projcache keeps scanWorkspaces discovering a
        // session whose DSH log is gone, and inspectSession can still resolve
        // its preset. The persisted session corpus is the only authoritative
        // "this session exists" check, so mark entries absent from it as
        // missing (prune later tombstones them). Live sessions are never marked.
        if (typeof listSessions === 'function' && registry.list().length > 0) {
          try {
            const records = await bounded(listSessions(), 10000)
            if (Array.isArray(records) && records.length > 0) {
              const corpus = new Set()
              for (const record of records) {
                const id = record?.header?.id ?? record?.sessionId
                if (typeof id === 'string') corpus.add(id)
                // DSH 0.3 removed sessionQuery.inspectSession. The persisted
                // corpus still carries the header, so hydrate old sessions
                // from it instead of leaving them gray and unpickable.
                const preset = record?.header?.agentPreset
                if (typeof id === 'string' && typeof preset === 'string') {
                  const previous = cached(id) ?? {}
                  if (previous.presetLoaded !== true) {
                    metadata.set(id, { ...previous, preset, presetLoaded: true })
                    version += 1
                  }
                }
              }
              for (const entry of registry.list()) {
                if (corpus.has(entry.sessionId)) continue
                if (agents?.get?.(entry.sessionId) !== undefined) continue
                if (sessions?.get?.(entry.sessionId) !== undefined) continue
                const previous = cached(entry.sessionId) ?? {}
                if (previous.missing === true) continue
                metadata.set(entry.sessionId, { ...previous, missing: true })
                version += 1
              }
            }
          } catch { /* best effort */ }
        }
        if (!ready) { ready = true; version += 1 }
      })().finally(() => { hydrateInFlight = null })
      return hydrateInFlight
    },
  }
}
