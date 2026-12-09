import { createRegistryTools } from '../../adapter/src/tools.mjs'

/**
 * Register the remote-registry tools on a DSH plugin context.
 * The real plugin wires this behind `registry.mode=remote`.
 */
export function registerRegistryTools(ctx, options = {}) {
  const tools = createRegistryTools(options)
  for (const tool of tools) ctx.tools.register(tool)
  return tools.map(tool => tool.name)
}
