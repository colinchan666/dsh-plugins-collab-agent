/**
 * Per-Agent tool visibility for DSH 0.3.
 *
 * DSH 0.3 removed `ctx.tools.register(tool, { when })`. A provider registers
 * tools once, includes a registry, and then adds names to each Agent as its
 * state changes. This small registry implements the same `get`/`getAll`
 * contract without importing a DSH package from the profile.
 */
export class ScopedAgentToolRegistry {
  constructor() {
    this.tools = new Map()
    this.added = new WeakMap()
  }

  register(tool) {
    this.tools.set(tool.name, tool)
    return () => { this.tools.delete(tool.name) }
  }

  get(name, scope) {
    if (scope !== undefined && this.added.get(scope)?.has(name) !== true) return undefined
    return this.tools.get(name)
  }

  getAll(scope) {
    const all = [...this.tools.values()]
    if (scope === undefined) return all
    const names = this.added.get(scope)
    return names === undefined ? [] : all.filter(tool => names.has(tool.name))
  }

  set(agent, names) {
    const missing = names.filter(name => !this.tools.has(name))
    if (missing.length > 0) {
      throw new Error(`cannot add unregistered tools ${missing.join(', ')} to an Agent`)
    }
    this.added.set(agent, new Set(names))
  }
}
