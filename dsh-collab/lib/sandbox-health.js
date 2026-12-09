/**
 * Inspect (and optionally prune) per-session sandbox roots.
 *
 * Roots are added when a session is bound to a delivery/data directory. When
 * that directory is moved (for example after a dataset round is archived) the
 * root becomes a dead path. Keeping dead roots is harmless for correctness
 * because the sandbox wrapper filters them, but they leak and show up in
 * diagnostics.
 */
export function inspectSandboxRoots({ tables, exists = () => true, prune = false } = {}) {
  const issues = []
  const seen = new Set()
  for (const table of tables) {
    for (const [sessionId, roots] of table) {
      for (const root of [...roots]) {
        if (exists(root)) continue
        const key = `${sessionId}\0${root}`
        if (!seen.has(key)) {
          seen.add(key)
          issues.push({ sessionId, root })
        }
        if (prune) roots.delete(root)
      }
      if (prune && roots.size === 0) table.delete(sessionId)
    }
  }
  return issues
}
