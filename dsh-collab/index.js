/**
 * Host half of the collaboration-session plugin.
 *
 * The left sidebar entry creates a Session whose Agent preset is `collab`.
 * For every such Agent this plugin prepares a per-session working directory
 * (`comm/` + `private/`), registers model-facing collaboration tools scoped to
 * that Agent, adds a prompt section describing the layout, and enforces the
 * foreign-work-directory boundary for file and shell tools.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { AuthorizationStore, authorizationPathFor } from './lib/auth.js'
import { NoticeStore } from './lib/notices.js'
import { RelationshipStore } from './lib/relationships.js'
import { applyPatchTargets, shellWriteTargets } from './lib/write-scope.js'
import { RequestStore } from './lib/requests.js'
import { TaskStore } from './lib/tasks.js'
import {
  SUBDIR, SessionRegistry, credentialPath, defaultRegistryPath, discoverSiblingWorkdirs,
  ensureSessionLayout, findForeignAncestorAccess, findForeignSessionAccess,
  findForeignSessionAccessInCommand, findSuspiciousSearchPattern, inboxCount,
  canonicalPath, configureFileLocks, isDirectory, isSessionId, listInbox, markRead, migrateSessionArchive, mkdirp, readJson, sendMessage, writeJson,
} from './lib/layout.js'
import { TEXT_OUTPUT, NO_PARAMETERS, SEND_PARAMETERS, INBOX_PARAMETERS, TASK_OPEN_PARAMETERS, TASK_CREATE_PARAMETERS, TASK_ASSIGN_PARAMETERS, TASK_ID_PARAMETERS, TASK_LIST_PARAMETERS, TASK_REJECT_PARAMETERS, TASK_PROGRESS_PARAMETERS, TASK_COMPLETE_PARAMETERS, TASK_FAIL_PARAMETERS, TASK_CLOSE_PARAMETERS, DELIVERY_LIST_PARAMETERS, DELIVERY_MANIFEST_PARAMETERS, REQUEST_DELIVER_PARAMETERS, REQUEST_SUBMIT_PARAMETERS, REQUEST_LIST_PARAMETERS, REQUEST_ACCEPT_PARAMETERS, REQUEST_REJECT_PARAMETERS, REQUEST_CANCEL_PARAMETERS, REQUEST_HEARTBEAT_PARAMETERS } from './lib/tool-schemas.js'
import { COLLAB_PRESET as PRESET, SUPERVISOR_PRESET as SUPERVISOR, COLLAB_PRESETS } from './lib/presets.js'
import { subtaskAliases } from './lib/task-aliases.js'
import { createDeliveryManifestService } from './lib/delivery-manifest.js'
import { AuditLog } from './lib/audit.js'
import { cancelBoundTask } from './lib/cancel-request.js'
import { createPanelApi } from './lib/panel-api.js'
import { createMessageTools } from './lib/message-tools.js'
import { createRequestTools } from './lib/request-tools.js'
import { createDeliveryTools } from './lib/delivery-tools.js'
import { createTaskTools } from './lib/task-tools.js'
import { createSessionDirectory } from './lib/session-directory.js'
import { RemoteRegistry } from './lib/remote-registry.js'
import { collectHealth } from './lib/health.js'
import { inspectSandboxRoots } from './lib/sandbox-health.js'
import { RemoteData } from './lib/remote-data.js'
import { ScopedAgentToolRegistry } from './lib/agent-tools.js'
import { ConflictStore, checkPromptConflict } from './lib/conflicts.js'
import { DataStore } from './lib/data-store.js'
import { createAccessPolicy } from './lib/access-policy.js'
import { promptText } from './lib/prompt.js'
import { taskDetail, taskLine } from './lib/task-views.js'

/** Cordis plugin name used by Loader diagnostics. */
export const name = 'dsh-collab-sessions'

/** Services required for session discovery, tools, prompts, and the working directory. */
const PACKAGE_DIR = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_INFO = (() => {
  const manifest = readJson(path.join(PACKAGE_DIR, 'package.json')) ?? {}
  return {
    name: typeof manifest.name === 'string' ? manifest.name : '@xmodelin/dsh-collab-sessions',
    version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
    dir: PACKAGE_DIR,
  }
})()

export const inject = ['tools', 'agents', 'systemPrompt', 'workingDirectory', 'commands', 'sessionQuery', 'agentPresets']

const MAX_MESSAGE_BYTES = 64 * 1024

/** Upper bound for one session's configured base prompt. */
const MAX_BASE_PROMPT = 16 * 1024

function describeError(error) {
  return error instanceof Error ? error.message : String(error)
}

function iso(time) {
  return typeof time === 'number' && Number.isFinite(time) ? new Date(time).toISOString() : 'unknown'
}

/** Prompt text visible only inside a collaboration session. */
function resolveOriginalCwd(ctx, session) {
  const headerCwd = session?.header?.cwd
  if (typeof headerCwd === 'string' && headerCwd.length > 0) return headerCwd
  const current = ctx.workingDirectory.get(session)
  const suffix = `${path.sep}${path.join(SUBDIR, 'sessions', session.id)}`
  const resolved = path.resolve(current)
  if (resolved.endsWith(suffix)) return resolved.slice(0, -suffix.length) || path.sep
  return current
}

function wakeText(message) {
  return [
    `[collab] A message from collaboration session ${message.from} is queued (message id ${message.id}).`,
    'Call collab_inbox to read and acknowledge it. Reply with collab_send target "' + message.from + '".',
  ].join('\n')
}

function makeWakeMessage(message) {
  return {
    id: crypto.randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: wakeText(message) }],
    source: { kind: 'collab-session', fromSessionId: message.from, messageId: message.id },
  }
}

/** Register the plugin. */
export function apply(ctx, config = {}) {
  configureFileLocks({
    timeoutMs: config.lockTimeoutMs,
    staleMs: config.lockStaleMs,
  })
  const dshHomePath = ctx.get('dshHomePath')
  const registryPath = typeof config.registryPath === 'string' && config.registryPath.length > 0
    ? config.registryPath
    : (typeof dshHomePath === 'function' ? dshHomePath('collab', 'registry.json') : defaultRegistryPath())
  const sharedRoot = typeof config.sharedRoot === 'string' && config.sharedRoot.length > 0
    ? path.resolve(config.sharedRoot)
    : path.join(path.dirname(registryPath), 'shared')
  const normalizeSharedDataPaths = (value) => {
    if (!Array.isArray(value)) return []
    const result = []
    for (const entry of value) {
      if (typeof entry !== 'string') continue
      const normalized = entry.trim().replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+$/, '')
      if (normalized.length === 0) continue
      if (normalized.split('/').some(segment => segment === '' || segment === '.' || segment === '..')) continue
      result.push(normalized)
    }
    return [...new Set(result)]
  }
  const sharedDataPaths = normalizeSharedDataPaths(config.sharedDataPaths)
  const requestTimeoutMs = Number.isFinite(Number(config.requestTimeoutMs))
    ? Math.max(100, Number(config.requestTimeoutMs))
    : 10 * 60 * 1000
  const executionTimeoutMs = Number.isFinite(Number(config.executionTimeoutMs))
    ? Math.max(100, Number(config.executionTimeoutMs))
    : 24 * 60 * 60 * 1000
  const perSessionSandbox = config.perSessionSandbox !== false && process.platform !== 'win32'
  const registry = new SessionRegistry(registryPath)
  const sessionDirectory = createSessionDirectory({
    registry,
    sessions: ctx.get('sessions'),
    sessionTitle: ctx.get('sessionTitle'),
    sessionQuery: {
      readTitle: (sessionId, signal) => ctx.get('sessionQuery')?.readTitle(sessionId, signal),
      inspectSession: (sessionId, read) => ctx.get('sessionQuery')?.inspectSession(sessionId, read),
      observeSession: (sessionId, options) => ctx.get('sessionQuery')?.observeSession(sessionId, options),
      listSessions: signal => ctx.get('sessionQuery')?.listSessions(signal),
    },
    agentPresets: { presetForSession: session => ctx.get('agentPresets')?.presetForSession(session) },
    archivedSessionIds: () => archivedSessionIds(),
    agents: ctx.agents,
    projections: () => ctx.get('sessionProjections'),
    onPrune: ids => audit.append('session.prune', { ids }),
  })
  const hydrateDirectory = () => {
    const started = Date.now()
    return sessionDirectory.hydrate()
      .then(() => {
        const removed = sessionDirectory.prune()
        const elapsed = Date.now() - started
        if (elapsed > 1000) warn(`directory hydrate took ${elapsed}ms (${sessionDirectory.list().length} entries, ${removed} pruned)`)
      })
      .catch(() => {})
  }
  void hydrateDirectory()
  const audit = new AuditLog(path.join(path.dirname(registryPath), 'audit.jsonl'))
  const archiveRetention = Number.isInteger(config.archiveRetention) && config.archiveRetention > 0 ? config.archiveRetention : 0
  const dataStore = new DataStore(path.join(sharedRoot, 'data'), { archiveRetention })
  const conflicts = new ConflictStore(
    typeof config.conflictsPath === 'string' && config.conflictsPath.length > 0
      ? config.conflictsPath
      : path.join(path.dirname(registryPath), 'conflicts.json'),
  )
  const auth = new AuthorizationStore(
    typeof config.authorizationPath === 'string' && config.authorizationPath.length > 0
      ? config.authorizationPath
      : authorizationPathFor(registryPath),
  )
  const relationships = new RelationshipStore(
    typeof config.relationshipsPath === 'string' && config.relationshipsPath.length > 0
      ? config.relationshipsPath
      : path.join(path.dirname(registryPath), 'relationships.json'),
  )
  const tasks = new TaskStore(
    typeof config.tasksPath === 'string' && config.tasksPath.length > 0
      ? config.tasksPath
      : path.join(path.dirname(registryPath), 'tasks.json'),
  )
  const requests = new RequestStore(
    typeof config.requestsPath === 'string' && config.requestsPath.length > 0
      ? config.requestsPath
      : path.join(path.dirname(registryPath), 'requests.json'),
  )
  const notices = new NoticeStore(
    typeof config.noticesPath === 'string' && config.noticesPath.length > 0
      ? config.noticesPath
      : path.join(path.dirname(registryPath), 'notices.json'),
  )
  const requestTimers = new Map()
  const executionTimers = new Map()
  const sandboxDeliveryRoots = new Map()
  const sandboxReadRoots = new Map()
  const deliveryInFlight = new Set()
  let noticeFlushInFlight = false
  /** Human-facing authorization operations shared by the UI Remote and commands. */
  const isKnownCollab = (id) => {
    if (collabSessions.has(id)) return true
    const entry = sessionDirectory.get(id)
    return entry !== undefined && entry.archived !== true && entry.missing !== true && entry.blank !== true && (entry.preset === PRESET || entry.preset === SUPERVISOR)
  }
  const collabAdmin = {
    isKnownCollab,
    audit: (limit = 100) => audit.tail(limit),
    listAuth: () => {
      void hydrateDirectory()
      return {
        registry: {
          mode: registryMode,
          url: typeof config.registryUrl === 'string' && config.registryUrl.length > 0 ? config.registryUrl : null,
          namespace: typeof config.registryNamespace === 'string' && config.registryNamespace.length > 0 ? config.registryNamespace : null,
          dataUrl: remoteDataUrl ?? null,
        },
        pairs: auth.listPairs().filter(pair => isKnownCollab(pair.a) && isKnownCollab(pair.b)),
        pending: auth.listPending().filter(grant => isKnownCollab(grant.from) && isKnownCollab(grant.to)),
        sessions: sessionDirectory.list().filter(entry => entry.archived !== true && entry.missing !== true && entry.blank !== true && (entry.metadataReady === false || entry.preset === PRESET || entry.preset === SUPERVISOR)),
        ready: sessionDirectory.isReady(),
        directoryVersion: sessionDirectory.getVersion(),
      }
    },
    authorize: (a, b) => {
      if (!isKnownCollab(a) || !isKnownCollab(b)) throw new Error('authorization requires two known collaboration sessions')
      auth.authorize(a, b, 'ui')
      audit.append('authorization.authorize', { a, b })
      return collabAdmin.listAuth()
    },
    revoke: (a, b) => {
      auth.revoke(a, b)
      audit.append('authorization.revoke', { a, b })
      return collabAdmin.listAuth()
    },
  }
  ctx.effect(() => {
    const dispose = ctx.provide('collabAdmin', collabAdmin)
    return () => { dispose() }
  }, 'collab:admin-service')
  /** Turn number of the current tool call, used to locate tasks in the chat. */
  const callTurns = new Map()
  /** Preset chosen for each collaboration session (collab or supervisor). */
  const sessionPresets = new Map()
  /** Session ids whose layout is ready and whose prompt section is installed. */
  const collabSessions = new Set()
  /** Per-agent prompt fibers, disposed with the agent or with this plugin. */
  const promptFibers = new Map()

  const warn = (message) => {
    try { ctx.logger.warn(`[collab] ${message}`) } catch { console.warn(`[collab] ${message}`) }
  }

  const agentTools = typeof ctx.tools.include === 'function' ? new ScopedAgentToolRegistry() : undefined
  const toolWhen = new Map()
  const registerTool = (definition) => {
    const { when, ...tool } = definition
    const predicate = typeof when === 'function' ? when : () => true
    toolWhen.set(tool.name, predicate)
    if (agentTools !== undefined) {
      agentTools.register(tool)
      return
    }
    ctx.tools.register(tool, { when: predicate })
  }
  const refreshAgentTools = (agent) => {
    if (agentTools === undefined) return
    const names = []
    for (const [name, predicate] of toolWhen) {
      try { if (predicate({ agent }) === true) names.push(name) } catch { /* not ready yet */ }
    }
    try { agentTools.set(agent, names) } catch (error) { warn(`could not scope tools for ${agent.id}: ${describeError(error)}`) }
  }
  const refreshAllAgentTools = () => {
    if (agentTools === undefined) return
    for (const agent of ctx.agents.list()) refreshAgentTools(agent)
  }

  const registryMode = config.registryMode === 'remote' ? 'remote' : 'local'
  const remoteDataUrl = registryMode === 'remote' && typeof config.registryDataUrl === 'string' && config.registryDataUrl.length > 0
    ? config.registryDataUrl
    : undefined
  const remoteData = remoteDataUrl === undefined
    ? undefined
    : new RemoteData({
        url: remoteDataUrl,
        token: typeof config.registryDataToken === 'string' && config.registryDataToken.length > 0
          ? config.registryDataToken
          : (typeof config.registryToken === 'string' && config.registryToken.length > 0 ? config.registryToken : undefined),
        namespace: typeof config.registryNamespace === 'string' && config.registryNamespace.length > 0
          ? config.registryNamespace
          : (typeof config.registryOrgId === 'string' ? config.registryOrgId : undefined),
      })
  const remoteDataRoot = typeof config.remoteDataRoot === 'string' && config.remoteDataRoot.length > 0
    ? path.resolve(config.remoteDataRoot)
    : path.join(path.dirname(registryPath), 'remote-data')
  const credentials = registryMode === 'remote' ? ctx.get('credentials') : undefined
  const remoteTokenKey = sessionId => `dsh-collab-sessions/remote-${sessionId}`
  const remoteTokenStore = credentials === undefined
    ? undefined
    : {
        read: async sessionId => {
          const record = await credentials.readRecord(remoteTokenKey(sessionId))
          return record?.kind === 'api-key' && typeof record.key === 'string' ? record.key : undefined
        },
        write: async (sessionId, token) => {
          await credentials.modifyRecord(remoteTokenKey(sessionId), async () => ({ kind: 'api-key', key: token }))
        },
        delete: async sessionId => {
          await credentials.deleteRecord(remoteTokenKey(sessionId))
        },
      }
  const remoteTasks = new Map()
  const remoteTaskTimers = new Map()
  const remoteTasksPath = path.join(path.dirname(registryPath), 'remote-tasks.json')
  const remoteTaskTtlMs = Number.isFinite(Number(config.remoteTaskTtlMs)) && Number(config.remoteTaskTtlMs) >= 60_000
    ? Number(config.remoteTaskTtlMs)
    : 7 * 24 * 60 * 60 * 1000
  const remoteSlaWindowMs = Number.isFinite(Number(config.remoteSlaWindowMs)) && Number(config.remoteSlaWindowMs) >= 60_000
    ? Number(config.remoteSlaWindowMs)
    : 7 * 24 * 60 * 60 * 1000
  const remoteTaskRetries = Number.isFinite(Number(config.remoteTaskRetries)) && Number(config.remoteTaskRetries) >= 0
    ? Math.min(10, Number(config.remoteTaskRetries))
    : 1
  const remoteTaskPolling = config.remoteTaskPolling !== false
  const remoteTaskPollMs = Number.isFinite(Number(config.remoteTaskPollMs)) && Number(config.remoteTaskPollMs) >= 100
    ? Number(config.remoteTaskPollMs)
    : 30_000
  const remoteTaskTimeoutMs = Number.isFinite(Number(config.remoteTaskTimeoutMs)) && Number(config.remoteTaskTimeoutMs) >= 1_000
    ? Number(config.remoteTaskTimeoutMs)
    : 10 * 60 * 1000
  const remoteTaskRetryDelayMs = Number.isFinite(Number(config.remoteTaskRetryDelayMs)) && Number(config.remoteTaskRetryDelayMs) >= 100
    ? Number(config.remoteTaskRetryDelayMs)
    : 1_000
  const remoteTaskPollers = new Map()
  const remotePollMetrics = { attempts: 0, results: 0, misses: 0, errors: 0 }
  const freshRemoteTasks = (tasks, now = Date.now()) => tasks.filter(task => (task.at ?? 0) >= now - remoteTaskTtlMs)
  try {
    const stored = JSON.parse(fs.readFileSync(remoteTasksPath, 'utf8'))
    if (Array.isArray(stored)) {
      for (const task of freshRemoteTasks(stored.slice(-200))) {
        if (typeof task?.taskId === 'string' && task.taskId.length > 0) remoteTasks.set(task.taskId, task)
      }
    }
  } catch { /* first run or unreadable cache */ }
  const persistRemoteTasks = () => {
    try {
      fs.mkdirSync(path.dirname(remoteTasksPath), { recursive: true, mode: 0o700 })
      const temporary = `${remoteTasksPath}.tmp`
      const recent = freshRemoteTasks([...remoteTasks.values()]).slice(-200)
      fs.writeFileSync(temporary, JSON.stringify(recent), { mode: 0o600 })
      fs.renameSync(temporary, remoteTasksPath)
    } catch (error) {
      warn(`could not persist remote task cache: ${describeError(error)}`)
    }
  }
  const recordRemoteTask = (taskId, fields) => {
    if (typeof taskId !== 'string' || taskId.length === 0) return
    const existing = remoteTasks.get(taskId) ?? {}
    remoteTasks.set(taskId, { ...existing, taskId, ...fields, at: Date.now() })
    if (['completed', 'failed', 'cancelled', 'timeout'].includes(fields.status)) {
      const timer = remoteTaskTimers.get(taskId)
      if (timer !== undefined) clearTimeout(timer)
      remoteTaskTimers.delete(taskId)
      stopRemoteTaskPoller(taskId)
    } else if (fields.direction === 'outbound' && (fields.status === 'dispatched' || fields.status === 'queued')) {
      startRemoteTaskPoller(taskId)
    }
    const cutoff = Date.now() - remoteTaskTtlMs
    for (const [id, task] of remoteTasks) {
      if ((task.at ?? 0) < cutoff) remoteTasks.delete(id)
    }
    if (remoteTasks.size > 200) {
      const oldest = [...remoteTasks.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).slice(0, remoteTasks.size - 200)
      for (const task of oldest) remoteTasks.delete(task.taskId)
    }
    persistRemoteTasks()
  }
  function stopRemoteTaskPoller(taskId) {
    const timer = remoteTaskPollers.get(taskId)
    if (timer !== undefined) clearInterval(timer)
    remoteTaskPollers.delete(taskId)
  }

  function startRemoteTaskPoller(taskId) {
    if (!remoteTaskPolling || remoteRegistry === undefined || remoteTaskPollers.has(taskId)) return
    const timer = setInterval(() => { void pollRemoteTask(taskId) }, remoteTaskPollMs)
    timer.unref?.()
    remoteTaskPollers.set(taskId, timer)
  }

  async function pollRemoteTask(taskId) {
    const record = remoteTasks.get(taskId)
    if (record === undefined || record.direction !== 'outbound'
      || ['completed', 'failed', 'cancelled', 'timeout', 'retrying'].includes(record.status)) {
      stopRemoteTaskPoller(taskId)
      return
    }
    if (Date.now() - (record.at ?? 0) > remoteTaskTimeoutMs) {
      stopRemoteTaskPoller(taskId)
      await handleRemoteTaskFailure(taskId, 'timeout')
      return
    }
    remotePollMetrics.attempts += 1
    try {
      const payload = await remoteRegistry.taskResult(taskId)
      const result = payload?.result
      remotePollMetrics.results += 1
      if (result?.ok === true) {
        recordRemoteTask(taskId, { status: 'completed' })
      } else if (result?.ok === false) {
        stopRemoteTaskPoller(taskId)
        await handleRemoteTaskFailure(taskId, 'failed')
      }
    } catch (error) {
      if (error?.status === 404) remotePollMetrics.misses += 1
      else remotePollMetrics.errors += 1
    }
  }

  async function handleRemoteTaskFailure(taskId, reason) {
    const record = remoteTasks.get(taskId)
    if (record === undefined) return
    const attempt = Number(record.attempt ?? 0)
    if (attempt >= remoteTaskRetries) {
      recordRemoteTask(taskId, { status: 'failed' })
      return
    }
    recordRemoteTask(taskId, { status: 'retrying', failure: reason })
    const delay = remoteTaskRetryDelayMs * 2 ** attempt
    const timer = setTimeout(() => {
      void retryRemoteTask(taskId, { force: true }).catch(error => {
        warn(`automatic retry failed for remote task ${taskId}: ${describeError(error)}`)
        recordRemoteTask(taskId, { status: 'failed' })
      })
    }, delay)
    timer.unref?.()
    remoteTaskTimers.set(taskId, timer)
  }

  async function retryRemoteTask(taskId, { force = false } = {}) {
    const original = remoteTasks.get(taskId)
    if (original === undefined || typeof original.instruction !== 'string' || typeof original.sessionId !== 'string') {
      throw new Error('remote task has no stored instruction to retry')
    }
    const attempt = Number(original.attempt ?? 0)
    if (!force && attempt >= remoteTaskRetries) return undefined
    stopRemoteTaskPoller(taskId)
    const nextTaskId = `${taskId}-retry-${crypto.randomUUID().slice(0, 8)}`
    const task = {
      taskId: nextTaskId,
      instruction: original.instruction,
      ...(typeof original.title === 'string' ? { title: original.title } : {}),
      ...(original.deadline === undefined ? {} : { deadline: original.deadline }),
    }
    const result = await remoteRegistry.task(original.sessionId, task, original.requesterSessionId)
    recordRemoteTask(nextTaskId, {
      sessionId: original.sessionId,
      requesterSessionId: original.requesterSessionId,
      direction: 'outbound',
      status: result.queued === true ? 'queued' : 'dispatched',
      instruction: original.instruction,
      title: original.title,
      deadline: original.deadline,
      attempt: attempt + 1,
    })
    recordRemoteTask(taskId, { status: 'retried' })
    return { ...result, sessionId: original.sessionId }
  }

  const remoteRegistry = registryMode === 'remote'
    ? new RemoteRegistry({
        url: typeof config.registryUrl === 'string' && config.registryUrl.length > 0
          ? config.registryUrl
          : 'http://127.0.0.1:8787',
        orgId: typeof config.registryOrgId === 'string' && config.registryOrgId.length > 0
          ? config.registryOrgId
          : 'org-default',
        namespace: typeof config.registryNamespace === 'string' && config.registryNamespace.length > 0
          ? config.registryNamespace
          : undefined,
        proof: config.registryProof,
        token: typeof config.registryToken === 'string' && config.registryToken.length > 0
          ? config.registryToken
          : undefined,
        autoRegister: config.registryAutoRegister !== false,
        heartbeatSeconds: Number.isFinite(Number(config.registryHeartbeatSeconds)) && Number(config.registryHeartbeatSeconds) >= 5
          ? Number(config.registryHeartbeatSeconds)
          : 30,
        maxTaskBytes: Number.isFinite(Number(config.registryTaskMaxBytes)) && Number(config.registryTaskMaxBytes) >= 1024
          ? Number(config.registryTaskMaxBytes)
          : 64 * 1024,
        capacity: Number.isFinite(Number(config.registryCapacity)) && Number(config.registryCapacity) >= 1
          ? Number(config.registryCapacity)
          : 1,
        warn,
        tokenStore: remoteTokenStore,
        onTask: (sessionId, task) => deliverRemoteTask(sessionId, task),
        onCancel: (sessionId, taskId) => cancelRemoteTask(sessionId, taskId),
        onResult: (sessionId, message) => handleRemoteTaskResult(sessionId, message),
      })
    : undefined

  try {
    fs.writeFileSync('/tmp/dsh-collab-registry-mode.json', JSON.stringify({
      mode: registryMode,
      hasRemote: remoteRegistry !== undefined,
      registryUrl: typeof config.registryUrl === 'string' ? config.registryUrl : null,
      at: new Date().toISOString(),
    }))
  } catch { /* diagnostic only */ }

  const syncRemoteDataset = async (datasetName) => {
    if (remoteRegistry === undefined) return
    const metadata = dataStore.read(datasetName)
    if (metadata === undefined || typeof metadata.currentVersion !== 'string') return
    try {
      await remoteRegistry.registerDataset(metadata.owner, {
        datasetName,
        version: metadata.currentVersion,
        visibility: 'namespace',
      })
      await remoteRegistry.refreshCard(metadata.owner, dataStore.listOwned(metadata.owner).map(dataset => dataset.datasetName))
    } catch (error) {
      warn(`could not register dataset ${datasetName} with the remote registry: ${describeError(error)}`)
    }
  }

  const removeRemoteDataset = async (owner, datasetName) => {
    if (remoteRegistry === undefined) return
    try {
      await remoteRegistry.removeDataset(owner, datasetName)
    } catch (error) {
      warn(`could not remove dataset ${datasetName} from the remote registry: ${describeError(error)}`)
    }
  }

  const workspacePaths = () => {
    const workspaces = ctx.get('workspaceRegistry')
    if (workspaces === undefined) return []
    try {
      return workspaces.list().map(workspace => workspace.path)
    } catch {
      return []
    }
  }

  const refreshRegistry = () => {
    const started = Date.now()
    try { registry.scanWorkspaces(workspacePaths()) } catch (error) { warn(`registry scan failed: ${describeError(error)}`) }
    const elapsed = Date.now() - started
    if (elapsed > 250) warn(`registry scan took ${elapsed}ms`)
    void hydrateDirectory()
  }

  const disposePrompt = (sessionId) => {
    const entry = promptFibers.get(sessionId)
    if (entry === undefined) return
    promptFibers.delete(sessionId)
    try {
      const disposing = entry.fiber.dispose()
      if (disposing !== undefined && typeof disposing.catch === 'function') {
        void disposing.catch((error) => { warn(`prompt cleanup failed: ${describeError(error)}`) })
      }
    } catch (error) {
      warn(`prompt cleanup failed: ${describeError(error)}`)
    }
  }

  const installPrompt = (agent, layout, role = PRESET) => {
    const previous = promptFibers.get(agent.id)
    if (previous !== undefined) {
      if (previous.agent === agent && previous.layout?.workdir === layout.workdir) return
      disposePrompt(agent.id)
    }
    try {
      const fiber = agent.ctx.inject(['systemPrompt'], (scope) => {
        scope.systemPrompt.section({
          name: 'collab:session',
          order: scope.systemPrompt.getSectionOrder('TOOL_SUBAGENT'),
          text: () => promptText(agent.id, layout, role, relationships, role === SUPERVISOR ? capabilityRoster(agent.id) : []),
        })
      })
      promptFibers.set(agent.id, { agent, fiber, layout, role })
    } catch (error) {
      warn(`could not install the collaboration prompt for ${agent.id}: ${describeError(error)}`)
    }
  }

  const pruneSandboxRoots = (sessionId) => {
    for (const table of [sandboxDeliveryRoots, sandboxReadRoots]) {
      const roots = table.get(sessionId)
      if (roots === undefined) continue
      for (const root of [...roots]) {
        try { if (!fs.existsSync(root)) roots.delete(root) } catch { roots.delete(root) }
      }
      if (roots.size === 0) table.delete(sessionId)
    }
  }

  const sandboxHealth = ({ prune = false } = {}) => inspectSandboxRoots({
    tables: [sandboxDeliveryRoots, sandboxReadRoots],
    exists: fs.existsSync,
    prune,
  })

  const bindDeliverySandbox = (sessionId, directory, writable = true) => {
    pruneSandboxRoots(sessionId)
    const resolved = path.resolve(directory)
    const reads = sandboxReadRoots.get(sessionId) ?? new Set()
    reads.add(resolved)
    sandboxReadRoots.set(sessionId, reads)
    if (writable) {
      const writes = sandboxDeliveryRoots.get(sessionId) ?? new Set()
      writes.add(resolved)
      sandboxDeliveryRoots.set(sessionId, writes)
    }
    try { mkdirp(directory, 0o755) } catch { /* the assignment will report a real mkdir failure */ }
  }

  const sharedRootVariants = () => {
    const forward = sharedRoot.replaceAll('\\', '/')
    return forward === sharedRoot ? [sharedRoot] : [sharedRoot, forward]
  }
  const commandMentionsSharedRoot = (command) => {
    const text = process.platform === 'win32' ? String(command).toLowerCase() : String(command)
    return sharedRootVariants().some(root => text.includes(process.platform === 'win32' ? root.toLowerCase() : root))
  }
  const isSharedDataReader = (sessionId) => isSupervisorSession(sessionId)
    || isManagedWorker(sessionId)
    || relationships.hasAuditOffer(sessionId)
    || dataStore.isWriterOrAuditor(sessionId)
  const sharedCommandAllowed = (command, sessionId) => {
    pruneSandboxRoots(sessionId)
    const roots = [...(sandboxReadRoots.get(sessionId) ?? [])].map(root => canonicalPath(root))
    const assets = isSharedDataReader(sessionId)
      ? sharedDataPaths.map(entry => canonicalPath(path.join(sharedRoot, entry)))
      : []
    if (roots.length === 0 && assets.length === 0) return false
    const text = String(command)
    const haystack = process.platform === 'win32' ? text.toLowerCase() : text
    const comparable = (value) => process.platform === 'win32' ? value.toLowerCase() : value
    const ownedBy = (resolved, list) => list.some(owned => comparable(resolved) === comparable(owned)
      || comparable(resolved).startsWith(`${comparable(owned)}${path.sep}`))
    for (const root of sharedRootVariants()) {
      const needle = process.platform === 'win32' ? root.toLowerCase() : root
      let cursor = 0
      while (true) {
        const index = haystack.indexOf(needle, cursor)
        if (index < 0) break
        const token = text.slice(index).split(/[\s;&|"'`]+/u)[0]
        const resolved = canonicalPath(token)
        if (!ownedBy(resolved, roots) && !ownedBy(resolved, assets)) return false
        cursor = index + needle.length
      }
    }
    return true
  }

  const releaseDeliverySandbox = (sessionId, directory) => {
    const roots = sandboxDeliveryRoots.get(sessionId)
    if (roots === undefined) return
    roots.delete(path.resolve(directory))
    if (roots.size === 0) sandboxDeliveryRoots.delete(sessionId)
  }

  const installSandboxWrapper = (policy) => {
    if (!perSessionSandbox) return
    if (policy === undefined || typeof policy.resolve !== 'function') return
    const original = policy.resolve.bind(policy)
    const wrapped = (request = {}) => {
      const resolved = original(request)
      const session = request?.session
      if (session === undefined || resolved.mode !== 'workspace-write') return resolved
      const entry = registry.get(session.id)
      if (entry === undefined) return resolved
      const roots = sandboxDeliveryRoots.get(session.id)
      const live = roots === undefined
        ? undefined
        : [...roots].filter(root => { try { return fs.existsSync(root) } catch { return false } })
      const additional = live === undefined
        ? resolved.additionalWritableRoots
        : [...new Set([...(resolved.additionalWritableRoots ?? []), ...live])]
      return {
        ...resolved,
        workspaceRoot: entry.workdir,
        ...(additional === undefined || additional.length === 0 ? {} : { additionalWritableRoots: additional }),
      }
    }
    try {
      policy.resolve = wrapped
    } catch (error) {
      warn(`could not install per-session OS sandbox: ${describeError(error)}`)
      return
    }
    ctx.effect(() => () => {
      try { policy.resolve = original } catch { /* best effort */ }
    }, 'collab:per-session-sandbox')
  }

  const installPerSessionSandbox = () => {
    if (!perSessionSandbox) return
    if (typeof ctx.inject === 'function') {
      ctx.inject(['sandboxPolicy'], (scope) => {
        installSandboxWrapper(scope.sandboxPolicy)
      })
      return
    }
    installSandboxWrapper(ctx.get('sandboxPolicy'))
  }

  const setupAgent = async (agent, { force = false, preset } = {}) => {
    try {
      const session = agent.session
      if (session === undefined) return false
      if (session.header?.origin === 'subagent') return false
      // A reused blank Session records the requested preset as a durable
      // `agent-preset/selected` event, so the header is not authoritative.
      const currentPreset = ctx.get('agentPresets')?.presetForSession(session) ?? session.header?.agentPreset
      const effectivePreset = force && typeof preset === 'string' ? preset : currentPreset
      if (!COLLAB_PRESETS.has(effectivePreset)) return false
      const role = effectivePreset === SUPERVISOR ? SUPERVISOR : PRESET
      // The Session belongs to the Workspace it was created in; the plugin
      // gives it a per-session working directory inside that Workspace.
      const registeredOriginal = registry.get(agent.id)?.originalCwd
      const originalCwd = typeof registeredOriginal === 'string'
        ? registeredOriginal
        : resolveOriginalCwd(ctx, session)
      const layout = ensureSessionLayout({ originalCwd, sessionId: agent.id, preset: effectivePreset })
      try {
        registry.upsert({
          sessionId: agent.id,
          originalCwd,
          workdir: layout.workdir,
          createdAt: layout.meta.createdAt,
          updatedAt: Date.now(),
        })
        sessionDirectory.updatePreset(agent.id, effectivePreset)
      } catch (error) {
        warn(`could not update the collaboration registry: ${describeError(error)}`)
      }
      // Move once. Later resumes must not undo a user- or model-initiated `cd`.
      if (layout.meta.workingDirectorySet !== true) {
        try {
          const current = ctx.workingDirectory.get(session)
          if (path.resolve(current) !== path.resolve(layout.workdir)) {
            await ctx.workingDirectory.set(agent, layout.workdir)
          }
          layout.meta.workingDirectorySet = true
          layout.meta.updatedAt = Date.now()
          writeJson(path.join(layout.workdir, 'session.json'), layout.meta, 0o600)
        } catch (error) {
          warn(`could not move ${agent.id} into ${layout.workdir}: ${describeError(error)}`)
          return false
        }
      }
      installPrompt(agent, layout, role)
      collabSessions.add(agent.id)
      sessionPresets.set(agent.id, effectivePreset)
      if (remoteRegistry !== undefined && remoteRegistry.autoRegister) {
        try {
          const registration = await remoteRegistry.register({ sessionId: agent.id, preset: effectivePreset, datasets: dataStore.listOwned(agent.id).map(dataset => dataset.datasetName) })
          try {
            fs.appendFileSync('/tmp/dsh-collab-registration.log', JSON.stringify({
              at: new Date().toISOString(), ok: true, sessionId: agent.id, preset: effectivePreset,
              sessionToken: typeof registration?.sessionToken === 'string',
            }) + '\n')
          } catch { /* diagnostic only */ }
        } catch (error) {
          try {
            fs.appendFileSync('/tmp/dsh-collab-registration.log', JSON.stringify({
              at: new Date().toISOString(), ok: false, sessionId: agent.id, preset: effectivePreset,
              error: describeError(error),
            }) + '\n')
          } catch { /* diagnostic only */ }
          warn(`remote registry registration failed for ${agent.id}: ${describeError(error)}`)
        }
      }
      for (const task of tasks.listForWorker(agent.id)) {
        const project = tasks.task(task.taskId)
        bindDeliverySandbox(agent.id, deliveryRoot(task.taskId), project?.status === 'open')
      }
      return true
    } catch (error) {
      warn(`session setup failed for ${agent?.id}: ${describeError(error)}`)
      return false
    }
  }

  const requireSelf = (exec) => {
    const sessionId = exec?.agent?.id
    if (!isSessionId(sessionId)) throw new Error('collaboration tools require a live session')
    let entry = registry.get(sessionId)
    if (entry === undefined) {
      refreshRegistry()
      entry = registry.get(sessionId)
    }
    if (entry === undefined || !collabSessions.has(sessionId)) {
      throw new Error('this session is not initialized as a collaboration session')
    }
    return entry
  }

  const isSupervisorSession = (sessionId) => sessionPresets.get(sessionId) === SUPERVISOR
  const isManagedWorker = (sessionId) => relationships.isWorker(sessionId)

  /** Communication is role-agnostic; inboxText filters by bilateral authorization. */
  const inboxPeerAllowed = () => true

  /** Deliver one task protocol message through the authenticated pair transport. */
  const deliverTaskNotice = async (self, targetId, payload) => {
    if (!auth.isAuthorized(self.sessionId, targetId)) {
      throw new Error('未授权：请在“协同授权”页授权双方。')
    }
    const peer = registry.get(targetId)
    if (peer === undefined) throw new Error(`unknown collaboration session: ${targetId}`)
    if (typeof peer.workdir !== 'string' || !isDirectory(peer.workdir)) {
      throw new Error(`target working directory is missing: ${String(peer.workdir)}`)
    }
    const message = sendMessage({
      selfId: self.sessionId,
      selfWorkdir: self.workdir,
      peerId: peer.sessionId,
      peerWorkdir: peer.workdir,
      kind: String(payload?.type ?? '').includes('request') ? 'request' : 'task',
      text: JSON.stringify(payload),
    })
    return wakePeer(peer.sessionId, message)
  }

  /** Queue before sending so a committed state change cannot lose its wake-up. */
  const sendTaskNotice = async (self, targetId, payload) => {
    const notice = notices.enqueue({ from: self.sessionId, to: targetId, payload })
    try {
      const delivery = await deliverTaskNotice(self, targetId, payload)
      notices.remove(notice.id)
      return delivery
    } catch (error) {
      notices.fail(notice.id, error)
      warn(`notice ${notice.id} queued for ${targetId}: ${describeError(error)}`)
      return `queued (${describeError(error)})`
    }
  }

  const flushNotices = async () => {
    if (noticeFlushInFlight) return
    noticeFlushInFlight = true
    try {
      notices.prune()
      for (const notice of notices.list()) {
        // Let the originating send finish first; a crash leaves it eligible
        // for the next sweep after the grace period.
        if (notice.attempts === 0 && Date.now() - notice.createdAt < 30000) continue
        const sender = registry.get(notice.from)
        if (sender === undefined || typeof sender.workdir !== 'string') continue
        try {
          await deliverTaskNotice(
            { sessionId: sender.sessionId, workdir: sender.workdir },
            notice.to,
            notice.payload,
          )
          notices.remove(notice.id)
        } catch (error) {
          notices.fail(notice.id, error)
        }
      }
    } finally {
      noticeFlushInFlight = false
    }
  }

  const MAX_DELIVERY_LIST_FILES = 2000
  const listDeliveryFiles = (root, base = root, out = []) => {
    if (out.length >= MAX_DELIVERY_LIST_FILES) { out.truncated = true; return out }
    let entries
    try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return out }
    for (const entry of entries) {
      if (out.length >= MAX_DELIVERY_LIST_FILES) { out.truncated = true; break }
      const full = path.join(root, entry.name)
      if (entry.isDirectory()) {
        listDeliveryFiles(full, base, out)
        continue
      }
      if (!entry.isFile()) continue
      let stat
      try { stat = fs.statSync(full) } catch { continue }
      out.push({
        path: path.relative(base, full),
        size: stat.size,
        modifiedAt: stat.mtimeMs,
      })
    }
    return out
  }
  const { buildDeliveryManifest, publishDeliveryAlias } = createDeliveryManifestService({
    sharedRoot,
    tasks,
    fs,
    path,
    crypto,
    mkdirp,
    writeJson,
    listDeliveryFiles,
    warn,
    maxFiles: MAX_DELIVERY_LIST_FILES,
  })
  const deliveryRoot = (taskId) => path.join(sharedRoot, taskId ?? 'default', 'artifacts')

  const peersText = (self) => {
    const entries = sessionDirectory.list().filter(entry => entry.sessionId !== self.sessionId && COLLAB_PRESETS.has(entry.preset) && !entry.archived)
    if (entries.length === 0) {
      return 'No other collaboration sessions are registered yet. Create another one from the left sidebar entry.'
    }
    const lines = [`This session: ${self.sessionId}`, '']
    for (const entry of entries) {
      const online = entry.online
      const credential = readJson(credentialPath(self.workdir, entry.sessionId)) !== undefined
      const unread = inboxCount(self.workdir, entry.sessionId)
      const authorized = auth.isAuthorized(self.sessionId, entry.sessionId)
      const role = isSupervisorSession(entry.sessionId)
        ? 'supervisor'
        : relationships.hasAuditOffer(entry.sessionId)
          ? 'auditor'
          : isManagedWorker(entry.sessionId)
            ? 'worker'
            : 'ordinary'
      const title = typeof entry.title === 'string' && entry.title.length > 0 ? `  title=${JSON.stringify(entry.title)}` : ''
      lines.push(
        `- ${entry.sessionId}  role=${role}  ${online ? 'online' : 'offline'}  authorized=${authorized ? 'yes' : 'no'}  unread=${unread}  credential=${credential ? 'yes' : 'no'}${title}`,
      )
    }
    return lines.join('\n')
  }

  const infoText = (self) => {
    const peers = sessionDirectory.list().filter(entry => entry.sessionId !== self.sessionId && !entry.archived)
    const lines = [
      `session id: ${self.sessionId}`,
      `preset: ${self.preset}`,
      `working directory: ${self.workdir} (other sessions are denied direct tool access)`,
      `communication directory: ${path.join(self.workdir, 'comm')} (pair-shared files; direct tool access from other sessions is denied)`,
      `private directory: ${path.join(self.workdir, 'private')} (session-only; mode 0700)`,
      `original workspace: ${self.originalCwd}`,
      '',
      `known peers: ${peers.length}`,
    ]
    for (const peer of peers) {
      const unread = inboxCount(self.workdir, peer.sessionId)
      const online = peer.online
      lines.push(`- ${peer.sessionId}  ${online ? 'online' : 'offline'}  unread=${unread}`)
    }
    return lines.join('\n')
  }

  const clearRequestTimer = (requestId) => {
    const timer = requestTimers.get(requestId)
    if (timer !== undefined) clearTimeout(timer)
    requestTimers.delete(requestId)
  }

  const sendRequestExpiredNotice = async (request) => {
    const supervisor = registry.get(request.supervisor)
    if (supervisor === undefined) return
    try {
      await sendTaskNotice(
        { sessionId: supervisor.sessionId, workdir: supervisor.workdir },
        request.requester,
        {
          type: 'collab-task/request-expired',
          version: 1,
          requestId: request.id,
          title: request.title,
          reason: request.reason,
        },
      )
    } catch (error) {
      warn(`request expiry notice failed for ${request.id}: ${describeError(error)}`)
    }
  }

  const expireRequest = async (requestId) => {
    const request = requests.get(requestId)
    if (request === undefined || request.status !== 'pending') {
      clearRequestTimer(requestId)
      return
    }
    clearRequestTimer(requestId)
    const expired = requests.expire(requestId)
    await sendRequestExpiredNotice(expired)
  }

  const scheduleRequestTimeout = (request) => {
    clearRequestTimer(request.id)
    if (request.status !== 'pending' || !Number.isFinite(request.expiresAt)) return
    const delay = Math.max(0, request.expiresAt - Date.now())
    const timer = setTimeout(() => {
      requestTimers.delete(request.id)
      void expireRequest(request.id).catch(error => {
        warn(`request timeout failed for ${request.id}: ${describeError(error)}`)
      })
    }, delay)
    timer.unref?.()
    requestTimers.set(request.id, timer)
  }

  const sweepRequestTimeouts = () => {
    const now = Date.now()
    for (const request of requests.list()) {
      if (request.status !== 'pending') {
        clearRequestTimer(request.id)
        continue
      }
      if (!Number.isFinite(request.expiresAt)) {
        const updated = requests.update(request.id, (entry) => {
          entry.expiresAt = entry.createdAt + requestTimeoutMs
        }, now)
        scheduleRequestTimeout(updated)
        continue
      }
      if (request.expiresAt <= now) {
        void expireRequest(request.id).catch(error => {
          warn(`request expiry failed for ${request.id}: ${describeError(error)}`)
        })
      } else {
        scheduleRequestTimeout(request)
      }
    }
  }

  const clearExecutionTimer = (requestId) => {
    const timer = executionTimers.get(requestId)
    if (timer !== undefined) clearTimeout(timer)
    executionTimers.delete(requestId)
  }

  const sendRequestOverdueNotice = async (request) => {
    const supervisor = registry.get(request.supervisor)
    if (supervisor === undefined) return
    try {
      await sendTaskNotice(
        { sessionId: supervisor.sessionId, workdir: supervisor.workdir },
        request.requester,
        {
          type: 'collab-task/request-overdue',
          version: 1,
          requestId: request.id,
          title: request.title,
          deadline: request.executionDeadlineAt,
        },
      )
    } catch (error) {
      warn(`request overdue notice failed for ${request.id}: ${describeError(error)}`)
    }
  }

  const markRequestOverdue = async (requestId) => {
    const request = requests.get(requestId)
    if (request === undefined || request.status !== 'accepted' || request.overdue === true) {
      clearExecutionTimer(requestId)
      return
    }
    clearExecutionTimer(requestId)
    const overdue = requests.markOverdue(requestId)
    await sendRequestOverdueNotice(overdue)
  }

  const scheduleExecutionDeadline = (request) => {
    clearExecutionTimer(request.id)
    if (request.status !== 'accepted' || request.overdue === true || !Number.isFinite(request.executionDeadlineAt)) return
    const delay = Math.max(0, request.executionDeadlineAt - Date.now())
    const timer = setTimeout(() => {
      executionTimers.delete(request.id)
      void markRequestOverdue(request.id).catch(error => {
        warn(`execution deadline failed for ${request.id}: ${describeError(error)}`)
      })
    }, delay)
    timer.unref?.()
    executionTimers.set(request.id, timer)
  }

  const sweepExecutionDeadlines = () => {
    const now = Date.now()
    for (const request of requests.list()) {
      if (request.status === 'delivered') {
        clearExecutionTimer(request.id)
        continue
      }
      if (request.status !== 'accepted') {
        clearExecutionTimer(request.id)
        continue
      }
      if (request.overdue === true) {
        clearExecutionTimer(request.id)
        continue
      }
      let deadline = request.executionDeadlineAt
      if (!Number.isFinite(deadline)) {
        const acceptedAt = Number.isFinite(request.resolvedAt) ? request.resolvedAt : request.updatedAt
        const updated = requests.update(request.id, (entry) => {
          entry.executionDeadlineAt = acceptedAt + executionTimeoutMs
        }, now)
        deadline = updated.executionDeadlineAt
      }
      if (deadline <= now) {
        void markRequestOverdue(request.id).catch(error => {
          warn(`execution deadline failed for ${request.id}: ${describeError(error)}`)
        })
      } else {
        scheduleExecutionDeadline(request)
      }
    }
  }

  const wakePeer = async (targetId, message) => {
    // Receiver gate: authorization can be revoked after the sender wrote the
    // file, so delivery re-checks the current pair.
    if (!auth.isAuthorized(message.from, targetId)) {
      return 'blocked（未授权：请在“协同授权”页授权双方）'
    }
    let target = ctx.agents.get(targetId)
    let resumed = false
    if (target === undefined) {
      // Wake through the Session controller when present: it composes the
      // target's Agent preset (its tools and prompt sections). A bare
      // `agents.resume` would create an agent holding only globally registered
      // tools, so a collab session woken by a message would lose `read`,
      // `bash`, and every other preset tool.
      const attempts = 3
      let lastError = 'unknown'
      for (let attempt = 0; attempt < attempts && target === undefined; attempt += 1) {
        if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 100 * 2 ** (attempt - 1)))
        try {
          const controller = ctx.get('sessionController')
          if (controller !== undefined) {
            const resolved = await controller.resolveAgent(targetId)
            target = resolved?.agent ?? ctx.agents.get(targetId)
            if (target === undefined) lastError = resolved?.error?.message ?? 'resume returned no agent'
          } else {
            const handle = await ctx.agents.resume({ resumeSessionId: targetId })
            target = handle?.agent
            if (target === undefined) lastError = 'resume returned no agent'
          }
        } catch (error) {
          // A concurrent wake may have resumed it between the lookup and here.
          target = ctx.agents.get(targetId)
          lastError = describeError(error)
        }
      }
      if (target === undefined) {
        return `queued (target is not live and resume failed after ${attempts} attempts: ${lastError})`
      }
      resumed = true
    }
    try {
      const wake = makeWakeMessage(message)
      // A running Agent (for example one inside wait_agent) must receive the
      // notification in its NEXT STEP; followup would queue it for the next
      // turn and leave wait_agent blocked until its timeout.
      if (target.status === 'running' && typeof target.steer === 'function') {
        target.steer(wake)
        return 'delivered live (steered into the target\'s next step; the message stays queued until collab_inbox runs)'
      }
      if (typeof target.followup === 'function') {
        target.followup(wake)
        return resumed
          ? 'delivered live (target resumed and woken; the message stays queued until collab_inbox runs)'
          : 'delivered live (target woken; the message stays queued until collab_inbox runs)'
      }
      if (typeof target.inject === 'function') {
        target.inject(wake)
        return 'delivered to the live target inbox (the message stays queued until collab_inbox runs)'
      }
      return 'queued (target agent does not accept inbox messages)'
    } catch (error) {
      return `queued (live delivery failed: ${describeError(error)})`
    }
  }

  async function handleRemoteTaskResult(_sessionId, message) {
    const remoteTaskId = typeof message?.taskId === 'string' ? message.taskId : undefined
    if (remoteTaskId === undefined) return
    const record = remoteTasks.get(remoteTaskId)
    if (record?.status === 'retried' || record?.status === 'cancelled') return
    const resultAt = Number(message.result?.at)
    if (record !== undefined && Number.isFinite(resultAt) && Number(record.resultAt) >= resultAt) return
    const version = Number.isFinite(resultAt) ? resultAt : undefined
    const latencyMs = version !== undefined && typeof record?.at === 'number'
      ? Math.max(0, version - record.at)
      : undefined
    const timing = latencyMs === undefined ? {} : { latencyMs }
    if (message.result?.cancelled === true || message.result?.summary === 'cancelled') {
      recordRemoteTask(remoteTaskId, { status: 'cancelled', resultAt: version, ...timing })
      return
    }
    if (message.result?.ok === true) {
      recordRemoteTask(remoteTaskId, { status: 'completed', resultAt: version, ...timing })
      return
    }
    if (message.result?.ok === false) {
      stopRemoteTaskPoller(remoteTaskId)
      recordRemoteTask(remoteTaskId, { resultAt: version, ...timing })
      await handleRemoteTaskFailure(remoteTaskId, 'failed')
    }
  }

  async function cancelRemoteTask(sessionId, remoteTaskId) {
    const record = remoteTasks.get(remoteTaskId)
    if (record?.subtaskId !== undefined) {
      try { tasks.cancel(record.subtaskId) } catch (error) { warn(`could not cancel local subtask ${record.subtaskId}: ${describeError(error)}`) }
    }
    recordRemoteTask(remoteTaskId, { sessionId, direction: 'inbound', status: 'cancelled' })
  }

  async function deliverRemoteTask(sessionId, task) {
    const taskId = typeof task?.taskId === 'string' ? task.taskId : 'unknown'
    const size = Buffer.byteLength(JSON.stringify(task), 'utf8')
    if (remoteRegistry !== undefined && size > remoteRegistry.maxTaskBytes) {
      recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'rejected' })
      warn(`remote task ${taskId} rejected: ${size} bytes exceeds the control-plane limit ${remoteRegistry.maxTaskBytes}`)
      if (typeof task?.taskId === 'string') {
        try { await remoteRegistry.reportTask(task.taskId, false, sessionId) } catch { /* best effort */ }
      }
      return false
    }
    const instruction = typeof task?.instruction === 'string'
      ? task.instruction
      : typeof task?.input === 'string'
        ? task.input
        : JSON.stringify(task?.input ?? task)
    let target = ctx.agents.get(sessionId)
    if (target === undefined) {
      try {
        const controller = ctx.get('sessionController')
        if (controller !== undefined) {
          const resolved = await controller.resolveAgent(sessionId)
          target = resolved?.agent ?? ctx.agents.get(sessionId)
        } else {
          const handle = await ctx.agents.resume({ resumeSessionId: sessionId })
          target = handle?.agent
        }
      } catch (error) {
        warn(`remote task ${taskId} resume failed for ${sessionId}: ${describeError(error)}`)
        return false
      }
    }
    if (target === undefined) {
      recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'failed' })
      warn(`remote task ${taskId} could not be delivered: session ${sessionId} is not live`)
      return false
    }
    let local
    try {
      local = tasks.createRemoteSubtask({
        worker: sessionId,
        remoteTaskId: taskId,
        title: typeof task?.title === 'string' ? task.title : `Remote ${taskId}`,
        instruction,
        origin: 'remote',
      })
    } catch (error) {
      warn(`could not create a local subtask for remote task ${taskId}: ${describeError(error)}`)
    }
    if (local !== undefined && task?.deadline !== undefined) {
      const deadline = typeof task.deadline === 'string' ? Date.parse(task.deadline) : Number(task.deadline)
      if (Number.isFinite(deadline) && deadline > Date.now()) {
        const timer = setTimeout(() => {
          void cancelRemoteTask(sessionId, taskId)
          void remoteRegistry?.reportTask(taskId, false, sessionId, { summary: 'deadline exceeded', failureKind: 'timeout' })
            .catch(error => warn(`could not report remote task timeout ${taskId}: ${describeError(error)}`))
        }, deadline - Date.now())
        timer.unref?.()
        remoteTaskTimers.set(taskId, timer)
      }
    }
    const hint = local === undefined
      ? `\n\nWhen finished, call collab_registry_task_report({ taskId: ${JSON.stringify(taskId)}, ok: true }) (or ok: false on failure).`
      : `\n\nLocal subtask: ${local.subtask.id}. When finished, call collab_task_complete({ subtaskId: ${JSON.stringify(local.subtask.id)}, summary: "..." }).`
    const message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: [{
        type: 'text',
        text: `[remote task ${taskId}]\n${instruction}${hint}`,
      }],
      source: { kind: 'remote-registry', taskId },
    }
    if (target.status === 'running' && typeof target.steer === 'function') {
      target.steer(message)
      recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'delivered', subtaskId: local?.subtask.id })
      return true
    }
    if (typeof target.followup === 'function') {
      target.followup(message)
      recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'delivered', subtaskId: local?.subtask.id })
      return true
    }
    if (typeof target.inject === 'function') {
      target.inject(message)
      recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'delivered', subtaskId: local?.subtask.id })
      return true
    }
    recordRemoteTask(taskId, { sessionId, direction: 'inbound', status: 'failed' })
    warn(`remote task ${taskId} could not be delivered: session ${sessionId} does not accept messages`)
    return false
  }

  const inboxText = (self, peer, markReadEnabled) => {
    const result = listInbox({ selfId: self.sessionId, selfWorkdir: self.workdir })
    const selected = peer === undefined ? result.messages : result.messages.filter(item => item.peerId === peer)
    const allowed = selected.filter(item => inboxPeerAllowed(self.sessionId, item.peerId))
    const authorized = allowed.filter(item => auth.isAuthorized(self.sessionId, item.peerId))
    const blocked = selected.length - authorized.length
    if (markReadEnabled) {
      for (const item of authorized) {
        try { markRead(item.file, self.workdir) } catch (error) { warn(`could not mark ${item.message.id} read: ${describeError(error)}`) }
      }
    }
    const lines = []
    if (authorized.length === 0) lines.push('No unread messages.')
    for (const item of authorized) {
      lines.push(
        `from: ${item.message.from}`,
        `kind: ${item.message.kind ?? 'chat'}`,
        `message id: ${item.message.id}`,
        `sent: ${iso(item.message.createdAt)}`,
        '---',
        item.message.text,
        '',
      )
    }
    if (blocked > 0) lines.push(`${blocked} message(s) blocked by authorization.`)
    if (result.rejected > 0) lines.push(`Quarantined ${result.rejected} invalid or oversized message file(s).`)
    if (result.truncated > 0) lines.push(`${result.truncated} more message file(s) were not read in this call.`)
    if (peer !== undefined && selected.length === 0 && result.messages.length > 0) {
      lines.push(`Other peers still have ${result.messages.length} queued message(s); omit peer to read them.`)
    }
    return lines.join('\n').trimEnd()
  }

  const requireSupervisor = (exec) => {
    const sessionId = exec?.agent?.id
    if (!isSupervisorSession(sessionId)) throw new Error('this tool is available only to a supervisor session')
    return requireSelf(exec)
  }

  const requireWorker = (exec) => {
    const sessionId = exec?.agent?.id
    if (!isManagedWorker(sessionId)) throw new Error('this tool is available only to a registered worker session')
    return requireSelf(exec)
  }

  // Auditors accept/complete their audit subtasks too, so task execution tools
  // must accept either role while worker-only tools keep using requireWorker.
  const isManagedExecutor = (sessionId) => isManagedWorker(sessionId) || relationships.hasAuditOffer(sessionId)

  const requireExecutor = (exec) => {
    const sessionId = exec?.agent?.id
    if (!isManagedExecutor(sessionId)) throw new Error('this tool is available only to a registered worker or auditor session')
    return requireSelf(exec)
  }

  /** Stable short digest of one capability description. */
  const capabilityVersionOf = (name, description) => crypto
    .createHash('sha256')
    .update(`${name}\n${description}`)
    .digest('hex')
    .slice(0, 16)

  /** Current worker-owned capability, derived from title and base prompt. */
  const liveCapability = (worker) => {
    const entry = registry.get(worker)
    if (entry === undefined) return null
    let description = ''
    let updatedAt = entry.updatedAt
    try {
      const meta = readJson(path.join(entry.workdir, 'session.json'))
      if (typeof meta?.basePrompt === 'string') description = meta.basePrompt
      if (typeof meta?.updatedAt === 'number') updatedAt = meta.updatedAt
    } catch { /* the worker may not have a readable session yet */ }
    const directoryTitle = sessionDirectory.get(worker)?.title
    const name = typeof directoryTitle === 'string' && directoryTitle.trim().length > 0 ? directoryTitle.trim() : worker
    return {
      name,
      description,
      version: capabilityVersionOf(name, description),
      updatedAt,
      source: 'live',
    }
  }

  /** Effective capability: a human override if present, otherwise the live one. */
  const effectiveCapability = (relationship) => {
    if (relationship === null || relationship === undefined) return null
    const live = liveCapability(relationship.worker)
    const override = relationship.capabilityOverride
    if (override !== null && override !== undefined) {
      return {
        ...override,
        source: 'override',
        version: capabilityVersionOf(override.name, override.description ?? ''),
        live,
        changed: live !== null && relationship.capabilityVersion !== undefined
          ? live.version !== relationship.capabilityVersion
          : false,
      }
    }
    if (live === null) return null
    return {
      ...live,
      changed: relationship.capabilityVersion !== undefined
        ? live.version !== relationship.capabilityVersion
        : false,
    }
  }

  /** Compact live capability lines injected into the supervisor prompt each turn. */
  const capabilityRoster = (supervisor) => relationships.listForSupervisor(supervisor)
    .filter(relationship => relationship.offer === true && isFunctionalWorker(relationship.worker))
    .map(relationship => {
    const capability = effectiveCapability(relationship)
    const name = capability?.name ?? '(request-only)'
    const description = capability?.description ?? ''
    const source = capability?.source ?? 'none'
    const version = capability?.version ?? '-'
    return `- ${relationship.worker} capability=${JSON.stringify(name)} source=${source} version=${version}${capability?.changed === true ? ' changed=yes' : ''}${description.length === 0 ? '' : ` description=${JSON.stringify(description.slice(0, 500))}`}`
  })

  const isFunctionalWorker = (sessionId) => {
    const entry = sessionDirectory.get(sessionId)
    return entry !== undefined && entry.missing !== true && entry.blank !== true && entry.preset === PRESET
  }

  const workerCandidates = (supervisor) => sessionDirectory.list()
    .filter(entry => entry.sessionId !== supervisor && entry.preset === PRESET && entry.archived !== true && entry.missing !== true && entry.blank !== true)
    .map(entry => {
      const capability = liveCapability(entry.sessionId)
      return {
        sessionId: entry.sessionId,
        title: entry.title,
        online: entry.online,
        authorized: auth.isAuthorized(supervisor, entry.sessionId),
        basePrompt: capability?.description ?? '',
        capability,
        relationship: relationships.get(supervisor, entry.sessionId) ?? null,
      }
    })

  /** Turn number for one executing tool call, when the session event is known. */
  const turnForCall = (exec) => {
    const found = callTurns.get(String(exec?.callId))
    if (found === undefined) return undefined
    if (typeof exec?.agent?.id === 'string' && found.sessionId !== exec.agent.id) return undefined
    return found.turn
  }

  const deliveryDirFor = (task) => deliveryRoot(task.taskId)

  const reconcileRequestProjectBindings = () => {
    for (const request of requests.list().sort((left, right) => left.createdAt - right.createdAt)) {
      if (request.status !== 'accepted' || typeof request.taskId !== 'string') continue
      const project = tasks.task(request.taskId)
      if (project === undefined) continue
      if ((project.requestId ?? null) === null) {
        try {
          tasks.bindTask(project.id, request.id)
        } catch (error) {
          warn(`could not bind legacy request ${request.id} to project ${project.id}: ${describeError(error)}`)
        }
      }
      if (request.delivery !== null) {
        try { requests.markDelivered(request.id, request.delivery) } catch (error) {
          warn(`could not promote legacy delivery ${request.id}: ${describeError(error)}`)
        }
      }
    }
  }

  const pruneDeliveryAliases = () => {
    const root = path.join(sharedRoot, '.deliveries')
    let entries
    try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return }
    const active = new Set(
      requests.list()
        .map(request => request.delivery?.deliveryId)
        .filter(id => typeof id === 'string'),
    )
    const now = Date.now()
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      if (active.has(entry.name)) continue
      const target = path.join(root, entry.name)
      try {
        const age = now - fs.statSync(target).mtimeMs
        if (age > 7 * 24 * 60 * 60 * 1000) fs.rmSync(target, { recursive: true, force: true })
      } catch { /* alias may disappear concurrently */ }
    }
  }

  const taskTools = createTaskTools({
    ctx, tasks, relationships, auth, registry, requests, audit, deliveryRoot, deliveryDirFor,
    sendTaskNotice, releaseDeliverySandbox, bindDeliverySandbox, isFunctionalWorker,
    effectiveCapability, isSupervisorSession, isManagedWorker, isManagedExecutor, requireSupervisor, requireWorker, requireExecutor,
    requireSelf, turnForCall, collabSessions, sessionDirectory, sharedRoot, mkdirp, cancelBoundTask, conflicts, clearExecutionTimer,
    clearRequestTimer, scheduleRequestTimeout, requestTimeoutMs, subtaskAliases,
    reportRemoteTask: (remoteTaskId, ok, worker, result) => remoteRegistry?.reportTask(remoteTaskId, ok, worker, result),
  })

  const messageTools = createMessageTools({
    requireSelf, infoText, peersText, refreshRegistry, registry, auth, isSessionId,
    collabSessions, MAX_MESSAGE_BYTES, sendMessage, wakePeer, credentialPath,
    inboxText, isDirectory, collectHealth, tasks, requests, relationships, audit,
    collabAdmin, isSupervisorSession, sessionDirectory, agentPresets: ctx.get('agentPresets'), packageInfo: PACKAGE_INFO, dataStore, sandboxHealth,
  })

  const requestTools = createRequestTools({
    requireSelf, requireSupervisor, requests, tasks, relationships, auth, audit, collabSessions,
    scheduleExecutionDeadline, clearRequestTimer, sendTaskNotice, deliveryRoot, releaseDeliverySandbox,
    taskDetail, isSupervisorSession, isManagedWorker, deliveryDirFor, executionTimeoutMs,
  })

  const deliveryTools = createDeliveryTools({
    requireSupervisor, tasks, requests, auth, sharedRoot, listDeliveryFiles,
    MAX_DELIVERY_LIST_FILES, iso, buildDeliveryManifest, deliveryInFlight,
    publishDeliveryAlias, sendTaskNotice, audit, clearExecutionTimer, isSupervisorSession,
  })

  taskTools.push(...subtaskAliases([...requestTools, ...deliveryTools, ...taskTools]))
  const tools = [...messageTools, ...requestTools, ...deliveryTools, ...taskTools]


  if (config.advancedCommands === true) {
  ctx.commands.register({
    name: 'collab-auth',
    description: 'List, authorize, or revoke collaboration session communication pairs.',
    recordInput: false,
    handler: (invocation) => {
      const usage = 'usage: /collab-auth [list | authorize <sessionA> <sessionB> | grant <from> <to> | revoke <sessionA> <sessionB>]'
      const parts = invocation.rawInput.trim().split(/\s+/u).filter(Boolean)
      const action = parts[0] ?? 'list'
      const statePayload = () => JSON.stringify({ pairs: auth.listPairs(), pending: auth.listPending() })
      if (action === 'list') {
        return { kind: 'success', text: statePayload() }
      }
      if (action === 'authorize' || action === 'grant' || action === 'revoke') {
        const a = parts[1]
        const b = parts[2]
        if (!isSessionId(a) || !isSessionId(b) || a === b) return { kind: 'error', text: usage }
        if (action === 'revoke') {
          auth.revoke(a, b)
        } else {
          if (!collabAdmin.isKnownCollab(a) || !collabAdmin.isKnownCollab(b)) {
            return { kind: 'error', text: 'authorization requires two known collaboration sessions' }
          }
          if (action === 'authorize') auth.authorize(a, b, invocation.agent.id)
          else auth.grant(a, b, invocation.agent.id)
        }
        return { kind: 'success', text: statePayload() }
      }
      return { kind: 'error', text: usage }
    },
  })

  ctx.commands.register({
    name: 'collab-base',
    description: 'Read or set the current collaboration session base prompt.',
    recordInput: false,
    handler: (invocation) => {
      const usage = 'usage: /collab-base [get | set <base64>]'
      const parts = invocation.rawInput.trim().split(/\s+/u).filter(Boolean)
      const action = parts[0] ?? 'get'
      const sessionId = invocation.agent?.id
      if (!collabSessions.has(sessionId)) {
        return { kind: 'error', text: 'not a collaboration session' }
      }
      const entry = promptFibers.get(sessionId)
      if (entry === undefined) {
        return { kind: 'error', text: 'collaboration session is not initialized' }
      }
      const current = typeof entry.layout.meta.basePrompt === 'string' ? entry.layout.meta.basePrompt : ''
      if (action === 'get') {
        return { kind: 'success', text: JSON.stringify({ basePrompt: current }) }
      }
      if (action === 'set') {
        let text
        try {
          text = Buffer.from(parts[1] ?? '', 'base64').toString('utf8')
        } catch {
          return { kind: 'error', text: usage }
        }
        if (text.length > MAX_BASE_PROMPT) {
          return { kind: 'error', text: `base prompt exceeds ${String(MAX_BASE_PROMPT)} characters` }
        }
        entry.layout.meta.basePrompt = text
        entry.layout.meta.updatedAt = Date.now()
        try {
          writeJson(path.join(entry.layout.workdir, 'session.json'), entry.layout.meta, 0o600)
        } catch (error) {
          return { kind: 'error', text: `could not save base prompt: ${describeError(error)}` }
        }
        return { kind: 'success', text: JSON.stringify({ basePrompt: text }) }
      }
      return { kind: 'error', text: usage }
    },
  })

  ctx.commands.register({
    name: 'collab-link',
    description: 'Manage supervisor-worker authorization and live/pinned capability.',
    recordInput: false,
    handler: (invocation) => {
      const supervisor = invocation.agent?.id
      if (!isSupervisorSession(supervisor)) return { kind: 'error', text: 'not a supervisor session' }
      const usage = 'usage: /collab-link [get | link <worker> <base64-json> | pin <worker> | live <worker> | unlink <worker>]'
      const view = relationship => relationship === undefined
        ? undefined
        : { ...relationship, capability: effectiveCapability(relationship) }
      const parts = invocation.rawInput.trim().split(/\s+/u).filter(Boolean)
      const action = parts[0] ?? 'get'
      if (action === 'get') {
        return {
          kind: 'success',
          text: JSON.stringify({
            relationships: relationships.listForSupervisor(supervisor)
              .filter(relationship => isFunctionalWorker(relationship.worker))
              .map(view),
            workers: workerCandidates(supervisor),
          }),
        }
      }
      if (action === 'link' || action === 'unlink' || action === 'pin' || action === 'live') {
        const worker = parts[1]
        if (!isSessionId(worker) || worker === supervisor) return { kind: 'error', text: usage }
        const candidate = sessionDirectory.get(worker)
        if (candidate === undefined || candidate.preset !== PRESET) return { kind: 'error', text: 'worker must be a collaboration session' }
        if (action === 'unlink') {
          relationships.remove(supervisor, worker)
          auth.revoke(supervisor, worker)
          return { kind: 'success', text: JSON.stringify({ removed: true, worker, communicationRevoked: true }) }
        }
        const existing = relationships.get(supervisor, worker)
        if ((action === 'pin' || action === 'live') && existing === undefined) {
          return { kind: 'error', text: 'worker is not registered to this supervisor' }
        }
        if (action === 'pin' || action === 'live') {
          const live = liveCapability(worker)
          if (live === null) return { kind: 'error', text: 'worker session is unavailable' }
          try {
            const relationship = relationships.upsert({
              supervisor,
              worker,
              capabilityOverride: action === 'pin' ? live : null,
              capabilityVersion: live.version,
              offer: existing.offer,
              request: existing.request,
              createdBy: 'human',
            })
            return { kind: 'success', text: JSON.stringify({ relationship: view(relationship) }) }
          } catch (error) {
            return { kind: 'error', text: describeError(error) }
          }
        }
        let payload
        try {
          payload = JSON.parse(Buffer.from(parts[2] ?? '', 'base64').toString('utf8'))
        } catch {
          return { kind: 'error', text: 'link payload must be base64-encoded JSON' }
        }
        const live = liveCapability(worker)
        const override = payload?.override === true ? (payload?.capability ?? null) : undefined
        const offer = payload?.offer !== false
        const role = payload?.role === 'auditor' ? 'auditor' : 'worker'
        try {
          const relationship = relationships.upsert({
            supervisor,
            worker,
            capabilityOverride: override,
            capabilityVersion: live?.version,
            offer,
            role,
            createdBy: 'human',
          })
          auth.authorize(supervisor, worker, 'relationship')
          return { kind: 'success', text: JSON.stringify({ relationship: view(relationship), authorized: true }) }
        } catch (error) {
          return { kind: 'error', text: describeError(error) }
        }
      }
      return { kind: 'error', text: usage }
    },
  })

  ctx.commands.register({
    name: 'collab-board',
    description: 'Read the supervisor dashboard: relationships, tasks, subtasks, and worker candidates.',
    recordInput: false,
    handler: (invocation) => {
      const supervisor = invocation.agent?.id
      if (!isSupervisorSession(supervisor)) return { kind: 'error', text: 'not a supervisor session' }
      return {
        kind: 'success',
        text: JSON.stringify({
          relationships: relationships.listForSupervisor(supervisor)
            .filter(relationship => isFunctionalWorker(relationship.worker))
            .map(relationship => ({
            ...relationship,
            capability: effectiveCapability(relationship),
          })),
          workers: workerCandidates(supervisor),
          tasks: tasks.listTasks(supervisor).map(task => TaskStore.taskSummary(task)),
          subtasks: tasks.listForSupervisor(supervisor).map(subtask => TaskStore.summary(subtask)),
          requests: requests.listForSupervisor(supervisor).map(request => RequestStore.summary(request)),
        }),
      }
    },
  })
  }

  registerTool({
    name: 'collab_conflict_check',
    description: 'Check whether a prompt conflicts with the current session role or preset.',
    parameters: { type: 'object', properties: { prompt: { type: 'string' }, role: { type: 'string', enum: ['worker', 'auditor', 'supervisor'] }, preset: { type: 'string' } }, required: ['prompt'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const self = registry.get(exec?.agent?.id)
      const role = args?.role ?? (isSupervisorSession(exec.agent.id) ? 'supervisor' : (relationships.listForWorker(exec.agent.id).some(rel => rel.role === 'auditor') ? 'auditor' : 'worker'))
      return JSON.stringify(checkPromptConflict({ role, preset: args?.preset ?? self?.preset ?? 'collab', prompt: String(args?.prompt ?? '') }))
    },
  })
  registerTool({
    name: 'collab_conflict_raise',
    description: 'Raise a semantic role/prompt conflict for human approval.',
    parameters: { type: 'object', properties: { message: { type: 'string' }, requestedAction: { type: 'string' }, taskId: { type: 'string' }, subtaskId: { type: 'string' } }, required: ['message'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const id = exec.agent.id
      const role = isSupervisorSession(id) ? 'supervisor' : (relationships.listForWorker(id).some(rel => rel.role === 'auditor') ? 'auditor' : 'worker')
      const task = typeof args?.taskId === 'string' ? tasks.task(args.taskId) : (typeof args?.subtaskId === 'string' ? tasks.get(args.subtaskId) : undefined)
      const supervisor = task?.supervisor ?? relationships.listForWorker(id).find(rel => rel.offer === true)?.supervisor ?? id
      const conflict = conflicts.raise({ sessionId: id, supervisor, role, preset: role === 'supervisor' ? 'supervisor' : 'collab', prompt: String(args?.requestedAction ?? ''), scope: 'runtime', code: 'ROLE_PROMPT_CONFLICT', message: String(args?.message ?? ''), taskId: args?.taskId, subtaskId: args?.subtaskId })
      return JSON.stringify({ conflict })
    },
  })
  registerTool({
    name: 'collab_conflict_list',
    description: 'List pending role/prompt conflicts.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ conflicts: conflicts.listForSupervisor(exec.agent.id) }),
  })
  registerTool({
    name: 'collab_conflict_resolve',
    description: 'Approve or reject a pending role/prompt conflict.',
    parameters: { type: 'object', properties: { conflictId: { type: 'string' }, decision: { type: 'string', enum: ['approve', 'reject'] }, note: { type: 'string' } }, required: ['conflictId', 'decision'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ conflict: conflicts.resolve(String(args.conflictId), args.decision, exec.agent.id, args.note) }),
  })

  const sharedWithOf = metadata => Array.isArray(metadata?.sharedWith) ? metadata.sharedWith : []
  const isSharedReader = (metadata, sessionId) => sharedWithOf(metadata).includes(sessionId)
    || sharedWithOf(metadata).some(supervisor => relationships.get(supervisor, sessionId)?.offer === true)
  const canSeeProcess = (metadata, sessionId, config) => metadata.owner === sessionId
    || config?.writerSessionId === sessionId
    || auditorIdsOf(config).includes(sessionId)
  const publicDataset = dataset => ({
    datasetName: dataset.datasetName,
    displayName: dataset.displayName,
    status: dataset.status,
    currentVersion: dataset.currentVersion,
    activeRound: dataset.activeRound,
    fresh_date: dataset.fresh_date,
    owner: dataset.owner,
  })
  const visibleDatasets = (sessionId) => {
    if (isSupervisorSession(sessionId)) {
      const shared = dataStore.list()
        .filter(dataset => dataset.owner !== sessionId && isSharedReader(dataset, sessionId))
        .map(publicDataset)
      return [...dataStore.listOwned(sessionId), ...shared]
    }
    return dataStore.list()
      .filter(dataset => dataset.owner === sessionId
        || relationships.get(dataset.owner, sessionId)?.offer === true
        || isSharedReader(dataset, sessionId))
      .map(dataset => {
        const config = dataStore.supervisorConfig(dataset.owner)
        return canSeeProcess(dataset, sessionId, config) ? dataset : publicDataset(dataset)
      })
  }

  const auditorIdsOf = (config) => Array.isArray(config?.auditorSessionIds)
    ? config.auditorSessionIds
    : (typeof config?.auditorSessionId === 'string' ? [config.auditorSessionId] : [])

  registerTool({
    name: 'collab_data_list',
    description: 'List shared datasets visible to this session.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => JSON.stringify({ datasets: visibleDatasets(exec.agent.id) }),
  })
  registerTool({
    name: 'collab_data_path',
    description: 'Resolve a readable shared dataset version path and report whether the caller may directly write its draft content or an auditor directory.',
    parameters: {
      type: 'object',
      properties: {
        datasetName: { type: 'string' },
        version: { type: 'string' },
        path: { type: 'string', description: 'Shared-root-relative path under a configured sharedDataPaths entry.' },
      },
      required: [],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const sharedPath = typeof args?.path === 'string' ? args.path : undefined
      if (sharedPath !== undefined) {
        if (!isSharedDataReader(exec.agent.id)) throw new Error('shared data path is not readable by this session')
        const canonicalRoot = canonicalPath(sharedRoot)
        const resolved = canonicalPath(path.isAbsolute(sharedPath) ? sharedPath : path.resolve(sharedRoot, sharedPath))
        const relative = path.relative(canonicalRoot, resolved).split(path.sep).filter(Boolean).join('/')
        if (!sharedDataPaths.some(entry => relative === entry || relative.startsWith(`${entry}/`))) throw new Error('shared data path is not configured')
        bindDeliverySandbox(exec.agent.id, resolved, false)
        return JSON.stringify({ path: resolved, read: true, write: false })
      }
      const datasetName = String(args?.datasetName ?? '')
      if (datasetName.length === 0) throw new Error('datasetName or path is required')
      const version = typeof args?.version === 'string' ? args.version : undefined
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const isOwner = metadata.owner === exec.agent.id
      const isWriter = config.writerSessionId === exec.agent.id
      const isAuditor = auditorIdsOf(config).includes(exec.agent.id)
      const offered = relationships.get(metadata.owner, exec.agent.id)?.offer === true
      const shared = isSharedReader(metadata, exec.agent.id)
      let dir
      if (version !== undefined) {
        if (!isOwner && !isWriter && !isAuditor && version !== metadata.currentVersion) throw new Error('dataset version is not readable by this session')
        if (!metadata.versions.some(item => item.id === version)) throw new Error('unknown dataset version')
        dir = dataStore.resolveVersionPath(datasetName, version)
      } else if (isOwner || isWriter || isAuditor) {
        dir = dataStore.pendingPath(datasetName) ?? dataStore.currentPath(datasetName)
      } else if (offered || shared) {
        dir = dataStore.currentPath(datasetName)
      } else {
        throw new Error('dataset is not readable by this session')
      }
      if (dir === undefined) throw new Error('dataset has no readable version')
      const roundId = version ?? metadata.activeRound
      const round = metadata.versions.find(item => item.id === roundId)
      const writerWritable = isWriter && round !== undefined && round.kind === 'round'
        && (round.status === 'draft' || round.status === 'changes_requested')
      let auditDir
      if (isAuditor) {
        if (round !== undefined && round.kind === 'round' && round.status === 'pending_audit') {
          auditDir = path.join(dir, 'audit', exec.agent.id)
          bindDeliverySandbox(exec.agent.id, auditDir, true)
        }
      }
      bindDeliverySandbox(exec.agent.id, dir, writerWritable)
      return JSON.stringify({
        datasetName,
        path: dir,
        read: true,
        write: writerWritable,
        ...(auditDir === undefined ? {} : { auditDir, auditWrite: true }),
      })
    },
  })
  registerTool({
    name: 'collab_data_deprecate',
    description: 'Mark a shared dataset deprecated.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      if (dataStore.read(String(args.datasetName))?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      return JSON.stringify({ dataset: dataStore.setStatus(String(args.datasetName), 'deprecated') })
    },
  })
  registerTool({
    name: 'collab_data_rename',
    description: 'Rename a supervisor-owned shared dataset, keeping its version history.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, newName: { type: 'string' } }, required: ['datasetName', 'newName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      const result = dataStore.rename(datasetName, String(args?.newName ?? ''))
      void removeRemoteDataset(metadata.owner, datasetName)
      void syncRemoteDataset(String(args?.newName ?? ''))
      return JSON.stringify({ dataset: result })
    },
  })
  registerTool({
    name: 'collab_data_delete',
    description: 'Soft-delete a supervisor-owned shared dataset; it moves to .deleted and can be restored.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      const result = dataStore.delete(datasetName)
      void removeRemoteDataset(metadata.owner, datasetName)
      return JSON.stringify({ dataset: result })
    },
  })
  registerTool({
    name: 'collab_data_restore',
    description: 'Restore a soft-deleted shared dataset from .deleted.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const deleted = dataStore.listDeleted().find(item => item.datasetName === datasetName)
      if (deleted === undefined || deleted.owner !== exec.agent.id) throw new Error('deleted dataset is not owned by this supervisor')
      const result = dataStore.restore(datasetName)
      void syncRemoteDataset(datasetName)
      return JSON.stringify({ dataset: result })
    },
  })
  registerTool({
    name: 'collab_data_compare',
    description: 'Compare the dataset-catalog.json of two versions and return added, removed, and changed paths.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, fromVersion: { type: 'string' }, toVersion: { type: 'string' } }, required: ['datasetName', 'fromVersion', 'toVersion'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const visible = metadata.owner === exec.agent.id
        || config.writerSessionId === exec.agent.id
        || auditorIdsOf(config).includes(exec.agent.id)
        || relationships.get(metadata.owner, exec.agent.id)?.offer === true
        || isSharedReader(metadata, exec.agent.id)
      if (!visible) throw new Error('dataset is not readable by this session')
      if (!canSeeProcess(metadata, exec.agent.id, config)) throw new Error('dataset version comparison is limited to the owner, writer, and auditors')
      return JSON.stringify({ datasetName, ...dataStore.compare(datasetName, String(args?.fromVersion), String(args?.toVersion)) })
    },
  })
  registerTool({
    name: 'collab_data_rollback',
    description: 'Open a new round from an existing version and submit it through the normal audit flow.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, fromVersion: { type: 'string' } }, required: ['datasetName', 'fromVersion'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const result = dataStore.rollback(metadata.owner, datasetName, exec.agent.id, String(args?.fromVersion))
      return JSON.stringify({ datasetName, ...result })
    },
  })
  registerTool({
    name: 'collab_data_manifest',
    description: 'Return a dataset version with its files and sha256 hashes for downstream consumption.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, version: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const privileged = metadata.owner === exec.agent.id
        || config.writerSessionId === exec.agent.id
        || auditorIdsOf(config).includes(exec.agent.id)
      const offered = relationships.get(metadata.owner, exec.agent.id)?.offer === true
      const shared = isSharedReader(metadata, exec.agent.id)
      if (!privileged && !offered && !shared) throw new Error('dataset is not readable by this session')
      const requested = typeof args?.version === 'string' ? args.version : metadata.currentVersion
      if (!privileged && requested !== metadata.currentVersion) throw new Error('dataset version is not readable by this session')
      const manifest = dataStore.manifest(datasetName, typeof args?.version === 'string' ? args.version : undefined)
      if (manifest.path !== null) bindDeliverySandbox(exec.agent.id, manifest.path, false)
      return JSON.stringify(manifest)
    },
  })
  registerTool({
    name: 'collab_data_share',
    description: 'Grant read-only access to the current version of a dataset to another supervisor workforce.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, supervisorId: { type: 'string' } }, required: ['datasetName', 'supervisorId'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      if (dataStore.read(datasetName)?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      return JSON.stringify({ dataset: dataStore.share(datasetName, String(args?.supervisorId ?? '')) })
    },
  })
  registerTool({
    name: 'collab_data_unshare',
    description: 'Revoke read-only access to a dataset from another supervisor workforce.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, supervisorId: { type: 'string' } }, required: ['datasetName', 'supervisorId'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      if (dataStore.read(datasetName)?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      return JSON.stringify({ dataset: dataStore.unshare(datasetName, String(args?.supervisorId ?? '')) })
    },
  })
  registerTool({
    name: 'collab_data_set_quality',
    description: 'Set optional quality gates for a dataset: JSON Schema, required fields, minimum rows, and freshness.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, quality: { type: 'object' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      if (dataStore.read(datasetName)?.owner !== exec.agent.id) throw new Error('dataset is not owned by this supervisor')
      return JSON.stringify({ dataset: dataStore.setQuality(datasetName, args?.quality === undefined ? null : args.quality) })
    },
  })
  registerTool({
    name: 'collab_data_validate',
    description: 'Validate a dataset version against its configured quality gates without submitting.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, version: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const visible = metadata.owner === exec.agent.id
        || config.writerSessionId === exec.agent.id
        || auditorIdsOf(config).includes(exec.agent.id)
        || relationships.get(metadata.owner, exec.agent.id)?.offer === true
        || isSharedReader(metadata, exec.agent.id)
      if (!visible) throw new Error('dataset is not readable by this session')
      return JSON.stringify({ datasetName, ...dataStore.validateVersion(datasetName, typeof args?.version === 'string' ? args.version : undefined) })
    },
  })
  registerTool({
    name: 'collab_data_create',
    description: 'Create a supervisor-owned shared dataset.',
    parameters: { type: 'object', properties: { name: { type: 'string' }, displayName: { type: 'string' }, description: { type: 'string' }, freshDate: { type: 'string' } }, required: ['name'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ dataset: dataStore.createForSupervisor(exec.agent.id, args) }),
  })
  registerTool({
    name: 'collab_data_set_prefix',
    description: 'Set the dataset name prefix used to namespace this supervisor datasets. The prefix is at most 8 characters and must be unique across supervisors.',
    parameters: { type: 'object', properties: { prefix: { type: 'string' } }, required: ['prefix'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ config: dataStore.setPrefix(exec.agent.id, String(args?.prefix ?? '')) }),
  })
  registerTool({
    name: 'collab_data_set_writer',
    description: 'Set the single shared-data writer for this supervisor.',
    parameters: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const target = String(args?.sessionId ?? '')
      const relationship = relationships.get(exec.agent.id, target)
      if (relationship?.offer !== true || relationship.role !== 'worker') throw new Error('session is not an offered worker')
      return JSON.stringify({ config: dataStore.setWriter(exec.agent.id, target) })
    },
  })
  registerTool({
    name: 'collab_data_set_auditor',
    description: 'Add a shared-data auditor for this supervisor. Multiple auditors are supported.',
    parameters: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => {
      const target = String(args?.sessionId ?? '')
      const relationship = relationships.get(exec.agent.id, target)
      if (relationship?.offer !== true || relationship.role !== 'auditor') throw new Error('session is not an offered auditor')
      return JSON.stringify({ config: dataStore.setAuditor(exec.agent.id, target) })
    },
  })
  registerTool({
    name: 'collab_data_remove_auditor',
    description: 'Remove one shared-data auditor from this supervisor.',
    parameters: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ config: dataStore.removeAuditor(exec.agent.id, String(args?.sessionId ?? '')) }),
  })
  registerTool({
    name: 'collab_data_set_audit_policy',
    description: 'Set how multiple auditors decide a round: all, any, or majority.',
    parameters: { type: 'object', properties: { policy: { type: 'string', enum: ['all', 'any', 'majority'] } }, required: ['policy'], additionalProperties: false },
    output: TEXT_OUTPUT,
    when: ({ agent }) => isSupervisorSession(agent.id),
    execute: (args, exec) => JSON.stringify({ config: dataStore.setAuditPolicy(exec.agent.id, String(args?.policy)) }),
  })
  registerTool({
    name: 'collab_data_begin_write',
    description: 'Start or resume the next audit round of a shared dataset. Rounds are named vN.M; a rejected round is closed and the next round is vN.(M+1). fromVersion names the base content to copy; an unknown value starts an empty round.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, fromVersion: { type: 'string', description: 'Base version to copy. Defaults to currentVersion; an unknown value starts an empty version.' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const draftPath = dataStore.beginWrite(metadata.owner, datasetName, exec.agent.id, args?.fromVersion)
      bindDeliverySandbox(exec.agent.id, draftPath, true)
      return JSON.stringify({ datasetName, version: path.basename(draftPath), path: draftPath })
    },
  })
  registerTool({
    name: 'collab_data_submit',
    description: 'Submit the current draft round for publication or audit.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const draft = metadata.versions.find(item => item.kind === 'round' && item.status === 'draft')
      const result = dataStore.submitWrite(metadata.owner, datasetName, exec.agent.id)
      if (draft !== undefined) releaseDeliverySandbox(exec.agent.id, dataStore.versionPath(datasetName, draft.id))
      void syncRemoteDataset(datasetName)
      return JSON.stringify({ dataset: result })
    },
  })
  registerTool({
    name: 'collab_data_audit',
    description: 'Approve, reject, or request changes on a pending audit round. Approval publishes the round as its major version (vN) and archives that major rounds; request_changes reopens the same round for the writer.',
    parameters: {
      type: 'object',
      properties: {
        datasetName: { type: 'string' },
        version: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'reject', 'request_changes'] },
        summary: { type: 'string', description: 'Optional conclusion summary (at most 2000 characters).' },
        evidence: {
          type: 'array',
          description: 'Optional evidence files under the auditor directory, each with its sha256 hash.',
          items: {
            type: 'object',
            properties: { path: { type: 'string', description: 'Path relative to the auditor directory.' }, sha256: { type: 'string' } },
            required: ['path', 'sha256'],
            additionalProperties: false,
          },
        },
      },
      required: ['datasetName', 'version', 'decision'],
      additionalProperties: false,
    },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const decision = String(args?.decision)
      const result = dataStore.auditWrite(metadata.owner, datasetName, String(args?.version), decision, exec.agent.id, {
        summary: args?.summary,
        evidence: args?.evidence,
      })
      if (decision === 'approve') {
        if (config.writerSessionId !== null) {
          releaseDeliverySandbox(config.writerSessionId, dataStore.versionPath(datasetName, String(args?.version)))
        }
        void syncRemoteDataset(datasetName)
      }
      releaseDeliverySandbox(
        exec.agent.id,
        path.join(dataStore.versionPath(datasetName, String(args?.version)), 'audit', exec.agent.id),
      )
      return JSON.stringify({ dataset: result })
    },
  })
  registerTool({
    name: 'collab_data_history',
    description: 'List the audit rounds of a shared dataset, newest first, including archived rounds.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, major: { type: 'string' } }, required: ['datasetName'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const visible = metadata.owner === exec.agent.id
        || config.writerSessionId === exec.agent.id
        || auditorIdsOf(config).includes(exec.agent.id)
        || relationships.get(metadata.owner, exec.agent.id)?.offer === true
        || isSharedReader(metadata, exec.agent.id)
      if (!visible) throw new Error('dataset is not readable by this session')
      const major = typeof args?.major === 'string' ? args.major : undefined
      const processVisible = canSeeProcess(metadata, exec.agent.id, config)
      const rounds = dataStore.history(datasetName, major)
      const visibleRounds = !processVisible
        ? rounds
            .filter(round => round.major === metadata.currentVersion)
            .map(round => ({
              id: round.id,
              kind: round.kind,
              major: round.major,
              round: round.round,
              status: round.status,
              createdAt: round.createdAt,
              archived: round.archived,
            }))
        : rounds
      return JSON.stringify({
        datasetName,
        currentVersion: metadata.currentVersion,
        activeRound: metadata.activeRound,
        auditPolicy: config.auditPolicy,
        rounds: visibleRounds,
      })
    },
  })
  registerTool({
    name: 'collab_data_verify',
    description: 'Re-verify the recorded audit evidence hashes of a dataset round, including archived rounds.',
    parameters: { type: 'object', properties: { datasetName: { type: 'string' }, version: { type: 'string' } }, required: ['datasetName', 'version'], additionalProperties: false },
    output: TEXT_OUTPUT,
    execute: (args, exec) => {
      const datasetName = String(args?.datasetName ?? '')
      const metadata = dataStore.read(datasetName)
      if (metadata === undefined) throw new Error('unknown dataset')
      const config = dataStore.supervisorConfig(metadata.owner)
      const visible = metadata.owner === exec.agent.id
        || config.writerSessionId === exec.agent.id
        || auditorIdsOf(config).includes(exec.agent.id)
        || relationships.get(metadata.owner, exec.agent.id)?.offer === true
        || isSharedReader(metadata, exec.agent.id)
      if (!visible) throw new Error('dataset is not readable by this session')
      if (!canSeeProcess(metadata, exec.agent.id, config)) throw new Error('audit evidence is limited to the owner, writer, and auditors')
      const round = metadata.versions.find(item => item.kind === 'round' && item.id === String(args?.version))
      if (round === undefined) throw new Error('unknown dataset version')
      return JSON.stringify({ datasetName, version: round.id, results: dataStore.verifyRoundEvidence(datasetName, round) })
    },
  })

  /** Management operations used by the UI Remote instead of slash commands. */
  const panel = (sessionId, operation, args) => {
    const op = String(operation ?? '')
    // The registry is global control-plane data. The UI uses a placeholder
    // session id so the Remote boundary can serve it without an open Session.
    if (op !== 'registry') {
      if (!isSessionId(sessionId)) throw new Error('not an initialized collaboration session')
      const known = collabSessions.has(sessionId) || registry.get(sessionId) !== undefined
      if (!known) throw new Error('not an initialized collaboration session')
    }
    const supervisor = op === 'registry' ? false : (isSupervisorSession(sessionId) || sessionDirectory.get(sessionId)?.preset === SUPERVISOR)
    if (op === 'directory') return sessionDirectory.list()
    if (op === 'registry') {
      try {
        fs.appendFileSync('/tmp/dsh-collab-panel.log', JSON.stringify({
          at: new Date().toISOString(),
          sessionId,
          mode: registryMode,
          hasRemote: remoteRegistry !== undefined,
          args: args ?? null,
        }) + '\n')
      } catch { /* diagnostic only */ }
      if (remoteRegistry === undefined) return { remote: false, mode: registryMode, sessions: [], tasks: [], total: 0, offset: 0, limit: 20 }
      const status = typeof args?.status === 'string' && args.status.length > 0 ? args.status : undefined
      const sessionFilter = typeof args?.sessionId === 'string' && args.sessionId.length > 0 ? args.sessionId : undefined
      const limit = Math.max(1, Math.min(100, Number.isFinite(Number(args?.limit)) ? Number(args.limit) : 20))
      const offset = Math.max(0, Number.isFinite(Number(args?.offset)) ? Number(args.offset) : 0)
      return remoteRegistry.list().then(listed => {
        try {
          fs.writeFileSync('/tmp/dsh-collab-panel-response.json', JSON.stringify({
            at: new Date().toISOString(),
            remote: true,
            mode: registryMode,
            sessions: Array.isArray(listed.sessions) ? listed.sessions.length : null,
          }))
        } catch { /* diagnostic only */ }
        let tasks = [...remoteTasks.values()].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
        if (status !== undefined) tasks = tasks.filter(task => task.status === status)
        if (sessionFilter !== undefined) tasks = tasks.filter(task => task.sessionId === sessionFilter)
        const windowMs = Number.isFinite(Number(args?.windowMs)) && Number(args.windowMs) >= 60_000
          ? Number(args.windowMs)
          : remoteSlaWindowMs
        const cutoff = Date.now() - windowMs
        const sla = { total: 0, completed: 0, failed: 0, cancelled: 0, successRate: 0, p50: 0, p95: 0, windowMs }
        const latencies = []
        for (const task of remoteTasks.values()) {
          if ((task.at ?? 0) < cutoff) continue
          sla.total += 1
          if (task.status === 'completed') sla.completed += 1
          else if (task.status === 'failed' || task.status === 'timeout') sla.failed += 1
          else if (task.status === 'cancelled') sla.cancelled += 1
          if (typeof task.latencyMs === 'number') latencies.push(task.latencyMs)
        }
        const finished = sla.completed + sla.failed + sla.cancelled
        sla.successRate = finished === 0 ? 0 : Math.round((sla.completed / finished) * 1000) / 10
        latencies.sort((a, b) => a - b)
        const percentile = ratio => latencies.length === 0
          ? 0
          : latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * ratio))]
        sla.p50 = percentile(0.5)
        sla.p95 = percentile(0.95)
        return {
          remote: true,
          sessions: listed.sessions ?? [],
          tasks: tasks.slice(offset, offset + limit),
          total: tasks.length,
          offset,
          limit,
          metrics: { ...remotePollMetrics },
          sla,
          registry: {
            mode: registryMode,
            url: remoteRegistry.url,
            namespace: remoteRegistry.namespace,
            dataUrl: remoteDataUrl ?? null,
          },
        }
      })
    }
    if (op === 'dataList') {
      if (!supervisor) throw new Error('not a supervisor session')
      const dataConfig = dataStore.supervisorConfig(sessionId)
      const offers = relationships.listForSupervisor(sessionId).filter(item => item.offer === true)
      return {
        datasets: dataStore.listOwned(sessionId),
        sharedDatasets: dataStore.list()
          .filter(dataset => dataset.owner !== sessionId && isSharedReader(dataset, sessionId))
          .map(dataset => ({
            datasetName: dataset.datasetName,
            displayName: dataset.displayName,
            status: dataset.status,
            currentVersion: dataset.currentVersion,
            activeRound: dataset.activeRound,
            fresh_date: dataset.fresh_date,
            owner: dataset.owner,
          })),
        supervisors: sessionDirectory.list()
          .filter(entry => entry.preset === 'supervisor' && entry.sessionId !== sessionId)
          .map(entry => entry.sessionId),
        datasetPrefix: dataConfig.datasetPrefix,
        writerSessionId: dataConfig.writerSessionId,
        auditorSessionId: dataConfig.auditorSessionIds[0] ?? null,
        auditorSessionIds: dataConfig.auditorSessionIds,
        workers: offers.filter(item => item.role === 'worker').map(item => item.worker),
        auditors: offers.filter(item => item.role === 'auditor').map(item => item.worker),
      }
    }
    if (op === 'dataTree') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      const metadata = dataStore.read(datasetName)
      if (metadata?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      // Only expose the viewable metadata files and the version directory skeleton;
      // never walk into version directories to list large data payloads.
      const datasetDir = dataStore.datasetDir(datasetName)
      const specFile = fs.existsSync(path.join(datasetDir, 'dataset-spec.md')) ? 'dataset-spec.md' : 'data_spec.md'
      const versions = metadata?.versions ?? []
      const majors = versions.filter(version => version.kind === 'major')
      const activeRounds = versions.filter(version => version.kind === 'round' && version.archived !== true)
      const archivedRounds = versions.filter(version => version.kind === 'round' && version.archived === true)
      const entries = [
        { path: 'data.json', type: 'file' },
        { path: specFile, type: 'file' },
        { path: 'versions', type: 'dir' },
        ...majors.map(version => ({ path: `versions/${version.id}`, type: 'dir' })),
        ...activeRounds.map(version => ({ path: `versions/${version.id}`, type: 'dir' })),
        ...(archivedRounds.length === 0 ? [] : [{ path: 'archive', type: 'dir' }]),
        ...archivedRounds.map(version => ({ path: version.archivePath, type: 'dir' })),
      ]
      return { entries }
    }
    if (op === 'dataRounds') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      const metadata = dataStore.read(datasetName)
      if (metadata?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      const config = dataStore.supervisorConfig(sessionId)
      const rounds = metadata.versions
        .filter(item => item.kind === 'round')
        .sort((left, right) => (Number(right.round) || 0) - (Number(left.round) || 0))
        .map(round => ({
          id: round.id,
          major: round.major,
          round: round.round,
          status: round.status,
          archived: round.archived === true,
          archivePath: round.archivePath ?? null,
          audits: (Array.isArray(round.audits) ? round.audits : (round.audit ? [round.audit] : [])).map(audit => ({
            auditorSessionId: audit.auditorSessionId,
            decision: audit.decision,
            summary: audit.summary ?? null,
            decidedAt: audit.decidedAt ?? null,
            evidence: audit.evidence ?? [],
          })),
          verification: dataStore.verifyRoundEvidence(datasetName, round),
        }))
      return {
        datasetName,
        currentVersion: metadata.currentVersion,
        activeRound: metadata.activeRound,
        auditPolicy: config.auditPolicy,
        versions: metadata.versions.map(version => ({ id: version.id, kind: version.kind, status: version.status })),
        rounds,
      }
    }
    if (op === 'dataFile') {
      if (!supervisor) throw new Error('not a supervisor session')
      if (dataStore.read(String(args?.datasetName))?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      const relative = String(args?.path ?? '')
      if (relative !== 'data.json' && relative !== 'dataset-spec.md' && relative !== 'data_spec.md') throw new Error('only data.json and dataset-spec.md can be viewed')
      const file = path.join(dataStore.datasetDir(String(args.datasetName)), relative)
      if (!fs.existsSync(file)) throw new Error('file does not exist')
      const raw = fs.readFileSync(file, 'utf8')
      let content = raw
      if (relative === 'data.json') {
        try { content = JSON.stringify(JSON.parse(raw), null, 2) } catch { /* keep raw */ }
      }
      return { path: relative, content }
    }
    if (op === 'dataCreate') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { dataset: dataStore.createForSupervisor(sessionId, args) }
    }
    if (op === 'dataSetPrefix') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { config: dataStore.setPrefix(sessionId, String(args?.prefix ?? '')) }
    }
    if (op === 'dataDeprecate') {
      if (!supervisor) throw new Error('not a supervisor session')
      if (dataStore.read(String(args?.datasetName))?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { dataset: dataStore.setStatus(String(args.datasetName), 'deprecated') }
    }
    if (op === 'dataRename') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { dataset: dataStore.rename(datasetName, String(args?.newName ?? '')) }
    }
    if (op === 'dataDelete') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { dataset: dataStore.delete(datasetName) }
    }
    if (op === 'dataDeleted') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { datasets: dataStore.listDeleted().filter(item => item.owner === sessionId) }
    }
    if (op === 'dataRestore') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      const deleted = dataStore.listDeleted().find(item => item.datasetName === datasetName)
      if (deleted === undefined || deleted.owner !== sessionId) throw new Error('deleted dataset is not owned by this supervisor')
      return { dataset: dataStore.restore(datasetName) }
    }
    if (op === 'dataCompare') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { compare: dataStore.compare(datasetName, String(args?.fromVersion), String(args?.toVersion)) }
    }
    if (op === 'dataShare' || op === 'dataUnshare') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      const target = String(args?.supervisorId ?? '')
      return { dataset: op === 'dataShare' ? dataStore.share(datasetName, target) : dataStore.unshare(datasetName, target) }
    }
    if (op === 'dataManifest') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      const manifest = dataStore.manifest(datasetName, typeof args?.version === 'string' ? args.version : undefined)
      if (manifest.path !== null) bindDeliverySandbox(sessionId, manifest.path, false)
      return { manifest }
    }
    if (op === 'dataSetQuality') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { dataset: dataStore.setQuality(datasetName, args?.quality === undefined ? null : args.quality) }
    }
    if (op === 'dataValidate') {
      if (!supervisor) throw new Error('not a supervisor session')
      const datasetName = String(args?.datasetName)
      if (dataStore.read(datasetName)?.owner !== sessionId) throw new Error('dataset is not owned by this supervisor')
      return { result: dataStore.validateVersion(datasetName, typeof args?.version === 'string' ? args.version : undefined) }
    }
    if (op === 'dataSetWriter' || op === 'dataSetAuditor') {
      if (!supervisor) throw new Error('not a supervisor session')
      const target = String(args?.sessionId ?? '')
      const relationship = relationships.get(sessionId, target)
      if (relationship === undefined || relationship.offer !== true) throw new Error('session has no offer relationship')
      const expected = op === 'dataSetWriter' ? 'worker' : 'auditor'
      if (relationship.role !== expected) throw new Error(`session is not a ${expected}`)
      return { config: op === 'dataSetWriter' ? dataStore.setWriter(sessionId, target) : dataStore.setAuditor(sessionId, target) }
    }
    if (op === 'dataRemoveAuditor') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { config: dataStore.removeAuditor(sessionId, String(args?.sessionId ?? '')) }
    }
    if (op === 'dataSetAuditPolicy') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { config: dataStore.setAuditPolicy(sessionId, String(args?.policy ?? 'all')) }
    }
    if (op === 'conflictResolve') {
      if (!supervisor) throw new Error('not a supervisor session')
      return { conflict: conflicts.resolve(String(args?.id ?? ''), String(args?.decision ?? ''), sessionId, args?.note) }
    }
    if (op === 'board') {
      if (!supervisor) throw new Error('not a supervisor session')
      return {
        relationships: relationships.listForSupervisor(sessionId)
          .filter(relationship => isFunctionalWorker(relationship.worker))
          .map(relationship => ({
          ...relationship,
          capability: effectiveCapability(relationship),
        })),
        workers: workerCandidates(sessionId),
        ready: sessionDirectory.isReady(),
        tasks: tasks.listTasks(sessionId).map(task => TaskStore.taskSummary(task)),
        subtasks: tasks.listForSupervisor(sessionId).map(subtask => TaskStore.summary(subtask)),
        requests: requests.listForSupervisor(sessionId).map(request => RequestStore.summary(request)),
        conflicts: conflicts.listForSupervisor(sessionId),
        datasets: dataStore.listOwned(sessionId),
      }
    }
    if (op === 'baseGet' || op === 'baseSet') {
      const entry = promptFibers.get(sessionId)
      if (entry === undefined) throw new Error('collaboration session is not initialized')
      if (op === 'baseGet') {
        return { basePrompt: typeof entry.layout.meta.basePrompt === 'string' ? entry.layout.meta.basePrompt : '' }
      }
      const value = typeof args?.value === 'string' ? args.value : ''
      if (value.length > MAX_BASE_PROMPT) throw new Error(`base prompt exceeds ${String(MAX_BASE_PROMPT)} characters`)
      const role = isSupervisorSession(sessionId) ? 'supervisor' : (relationships.listForWorker(sessionId).some(rel => rel.role === 'auditor') ? 'auditor' : 'worker')
      const check = checkPromptConflict({ role, preset: role === 'supervisor' ? 'supervisor' : 'collab', prompt: value })
      if (!check.allowed) throw new Error(check.findings.map(item => item.message).join('; '))
      if (check.requiresApproval) conflicts.raise({ sessionId, supervisor: role === 'supervisor' ? sessionId : (relationships.listForWorker(sessionId).find(rel => rel.offer === true)?.supervisor ?? sessionId), role, preset: role === 'supervisor' ? 'supervisor' : 'collab', prompt: value, scope: 'base-prompt', code: check.findings[0].code, message: check.findings[0].message })
      entry.layout.meta.basePrompt = value
      entry.layout.meta.updatedAt = Date.now()
      writeJson(path.join(entry.layout.workdir, 'session.json'), entry.layout.meta, 0o600)
      return { basePrompt: value }
    }
    if (op !== 'link' && op !== 'unlink' && op !== 'pin' && op !== 'live') {
      throw new Error(`unknown panel operation: ${op}`)
    }
    if (!supervisor) throw new Error('not a supervisor session')
    const worker = typeof args?.worker === 'string' ? args.worker : ''
    if (!isSessionId(worker) || worker === sessionId) throw new Error('invalid worker id')
    const candidate = sessionDirectory.get(worker)
    if (candidate === undefined || candidate.preset !== PRESET) throw new Error('worker must be a collaboration session')
    const view = relationship => relationship === undefined
      ? undefined
      : { ...relationship, capability: effectiveCapability(relationship) }
    if (op === 'unlink') {
      relationships.remove(sessionId, worker)
      auth.revoke(sessionId, worker)
      refreshAllAgentTools()
      return { removed: true, worker, communicationRevoked: true }
    }
    const existing = relationships.get(sessionId, worker)
    if ((op === 'pin' || op === 'live') && existing === undefined) {
      throw new Error('worker is not registered to this supervisor')
    }
    if (op === 'pin' || op === 'live') {
      const live = liveCapability(worker)
      if (live === null) throw new Error('worker session is unavailable')
      const relationship = relationships.upsert({
        supervisor: sessionId,
        worker,
        capabilityOverride: op === 'pin' ? live : null,
        capabilityVersion: live.version,
        offer: existing.offer,
        request: existing.request,
        role: existing.role ?? 'worker',
        createdBy: 'human',
      })
      return { relationship: view(relationship) }
    }
    const payload = args?.payload !== null && typeof args?.payload === 'object' ? args.payload : {}
    const live = liveCapability(worker)
    const override = payload?.override === true ? (payload?.capability ?? null) : undefined
    const offer = payload?.offer !== false
    const role = payload?.role === 'auditor' ? 'auditor' : 'worker'
    const relationship = relationships.upsert({
      supervisor: sessionId,
      worker,
      capabilityOverride: override,
      capabilityVersion: live?.version,
      offer,
      role,
      createdBy: 'human',
    })
    auth.authorize(sessionId, worker, 'relationship')
    return { relationship: view(relationship), authorized: true }
  }
  collabAdmin.panel = panel
  Object.assign(collabAdmin, createPanelApi(panel))

  for (const definition of tools) {
    registerTool({
      ...definition,
      when: definition.when ?? (({ agent }) => collabSessions.has(agent.id)),
    })
  }
  if (agentTools !== undefined) {
    ctx.effect(() => ctx.tools.include(agentTools), 'collab:agent-tools')
  }
  refreshAllAgentTools()

  ctx.tools.guard((exec) => {
    if (exec?.agent === undefined || !isSessionId(exec.agent.id)) return undefined
    const sessionId = exec.agent.id
    const self = registry.get(sessionId)
    // Relative paths resolve against the session's current directory, which may
    // differ from the collaboration layout after an explicit `cd`.
    const currentCwd = exec.agent.session === undefined ? undefined : ctx.workingDirectory.get(exec.agent.session)
    const selfWorkdir = currentCwd ?? self?.workdir
    if (typeof selfWorkdir !== 'string') return undefined
    const { deliveryAccessFor, sharedAccessDenied, managedWriteAllowed, allowedDeliveryPaths } = createAccessPolicy({
      sharedRoot,
      dataStore,
      relationships,
      sessionId,
      selfWorkdir,
      layoutWorkdir: self?.workdir ?? selfWorkdir,
      tasks,
      requests,
      isSupervisorSession,
      isManagedWorker,
      sharedDataPaths,
    })

    const byId = new Map()
    for (const entry of registry.list()) {
      if (typeof entry.workdir === 'string') byId.set(entry.sessionId, { sessionId: entry.sessionId, workdir: entry.workdir })
    }
    if (typeof self?.workdir === 'string') {
      for (const sibling of discoverSiblingWorkdirs(self.workdir)) {
        if (self?.workdir !== undefined && path.resolve(sibling.workdir) === path.resolve(self.workdir)) continue
        if (!byId.has(sibling.sessionId)) byId.set(sibling.sessionId, sibling)
      }
    }
    const roots = [...byId.values()]
    const options = { selfId: sessionId, selfWorkdir, selfLayoutWorkdir: self?.workdir, roots }
    const isCollabCaller = collabSessions.has(sessionId)
    const args = exec.arguments
    let hit
    switch (exec.name) {
      case 'bash':
      case 'pwsh': {
        const shellWorkdir = typeof args?.workdir === 'string' && args.workdir.length > 0
          ? path.resolve(selfWorkdir, args.workdir)
          : selfWorkdir
        // A collaboration shell whose cwd contains another session's work
        // directory could read it recursively; refuse that cwd. Normal project
        // sessions keep their full shell so the plugin does not break them.
        hit = (isCollabCaller ? findForeignAncestorAccess([shellWorkdir], options) : undefined)
          ?? findForeignSessionAccessInCommand(String(args?.command ?? ''), {
            ...options,
            selfWorkdir: shellWorkdir,
            checkAncestors: isCollabCaller,
          })
        if (hit === undefined && typeof args?.workdir === 'string') {
          hit = findForeignSessionAccess(allowedDeliveryPaths([args.workdir], true), options)
        }
        if (hit === undefined && isManagedWorker(sessionId)) {
          for (const target of shellWriteTargets(String(args?.command ?? ''), shellWorkdir)) {
            if (!managedWriteAllowed(target)) { hit = { workerWrite: target }; break }
          }
        }
        break
      }
      case 'working_directory':
        hit = findForeignSessionAccess(
          allowedDeliveryPaths([args?.cd].filter(value => typeof value === 'string'), true),
          options,
        )
        break
      case 'apply_patch': {
        const patch = String(args?.input ?? args?.patch ?? '')
        hit = findForeignSessionAccessInCommand(patch, options)
        if (hit === undefined && isManagedWorker(sessionId)) {
          for (const target of applyPatchTargets(patch, selfWorkdir)) {
            if (!managedWriteAllowed(target)) { hit = { workerWrite: target }; break }
          }
        }
        break
      }
      case 'office_render':
      case 'office_convert':
      case 'office_recalculate':
        hit = findForeignSessionAccess(
          allowedDeliveryPaths([args?.input].filter(value => typeof value === 'string'), true),
          options,
        )
        break
      case 'present':
        hit = findForeignSessionAccess(
          allowedDeliveryPaths(Array.isArray(args?.files) ? args.files.map(file => file?.path).filter(value => typeof value === 'string') : [], false),
          options,
        )
        break
      case 'read':
      case 'read_image':
        hit = findForeignSessionAccess(
          allowedDeliveryPaths([args?.path, args?.file_path, args?.filePath].filter(value => typeof value === 'string'), false),
          options,
        )
        break
      case 'write':
      case 'edit':
        hit = findForeignSessionAccess(
          allowedDeliveryPaths([args?.path, args?.file_path, args?.filePath].filter(value => typeof value === 'string'), true),
          options,
        )
        break
      case 'glob': {
        const globPath = typeof args?.path === 'string' ? args.path : selfWorkdir
        const pathAllowed = deliveryAccessFor(globPath, false)
        hit = findSuspiciousSearchPattern(String(args?.pattern ?? ''), options)
          ?? (isCollabCaller && !pathAllowed
            ? findForeignAncestorAccess([globPath].filter(value => typeof value === 'string'), options)
            : undefined)
          ?? findForeignSessionAccess(
            allowedDeliveryPaths([args?.path, args?.pattern].filter(value => typeof value === 'string'), false),
            options,
          )
        break
      }
      case 'grep': {
        const grepPath = typeof args?.path === 'string' ? args.path : selfWorkdir
        const pathAllowed = deliveryAccessFor(grepPath, false)
        hit = (isCollabCaller && !pathAllowed
          ? findForeignAncestorAccess([grepPath].filter(value => typeof value === 'string'), options)
          : undefined)
          ?? findSuspiciousSearchPattern(String(args?.pattern ?? ''), options)
          ?? findForeignSessionAccess(
            allowedDeliveryPaths([args?.path, args?.pattern].filter(value => typeof value === 'string'), false),
            options,
          )
        break
      }
      default:
        return undefined
    }
    if (hit === undefined) {
      const write = ['write', 'edit', 'apply_patch', 'working_directory', 'office_render', 'office_convert', 'office_recalculate'].includes(exec.name)
      const candidates = []
      if (typeof args?.path === 'string') candidates.push(args.path)
      if (typeof args?.file_path === 'string') candidates.push(args.file_path)
      if (typeof args?.filePath === 'string') candidates.push(args.filePath)
      if (typeof args?.input === 'string') candidates.push(args.input)
      if (typeof args?.cd === 'string') candidates.push(args.cd)
      if (Array.isArray(args?.files)) candidates.push(...args.files.map(file => file?.path).filter(value => typeof value === 'string'))
      if (exec.name === 'bash' || exec.name === 'pwsh') {
        const command = String(args?.command ?? '')
        const shellWorkdir = typeof args?.workdir === 'string' && args.workdir.length > 0
          ? path.resolve(selfWorkdir, args.workdir)
          : selfWorkdir
        if (commandMentionsSharedRoot(command)) {
          if (!sharedCommandAllowed(command, sessionId)) hit = { shared: sharedRoot }
        } else if (isManagedWorker(sessionId)) {
          hit = sharedAccessDenied([shellWorkdir], true)
        }
        if (hit === undefined && !sharedCommandAllowed(command, sessionId)) {
          const suspicious = command.split(/\s+/u).find(token => /shared[\\/]/i.test(token))
          if (suspicious !== undefined) {
            const resolved = path.resolve(selfWorkdir, suspicious)
            hit = { shared: resolved, path: resolved }
          }
        }
      }
      if (hit === undefined) hit = sharedAccessDenied(candidates, write)
      if (hit === undefined && isManagedWorker(sessionId) && ['write', 'edit'].includes(exec.name)) {
        for (const candidate of candidates) {
          if (!managedWriteAllowed(candidate)) { hit = { workerWrite: candidate }; break }
        }
      }
    }
    if (hit === undefined) return undefined
    if (hit.workerWrite !== undefined) {
      return {
        reason: `collab: managed worker may write only its assigned deliveryDir, private/, or comm/ (denied: ${hit.workerWrite})`,
        info: { name: 'CollabWorkerWriteScope', code: 'COLLAB_WORKER_WRITE_SCOPE' },
      }
    }
    if (hit.shared !== undefined) {
      return {
        reason: `collab: shared delivery path is not authorized for this session: ${hit.path ?? hit.shared}. Write only to the deliveryDir assigned by your task; use delivery tools for requester access.`,
        info: { name: 'CollabSharedDeliveryScope', code: 'COLLAB_SHARED_DELIVERY_SCOPE' },
      }
    }
    return {
      reason: `collab: session ${sessionId} may not access the work directory of session ${hit.sessionId}`,
      info: { name: 'CollabWorkdirScope', code: 'COLLAB_WORKDIR_SCOPE' },
    }
  })

  if (remoteRegistry !== undefined) {
    const registryWhen = ({ agent }) => collabSessions.has(agent.id)
    registerTool({
      name: 'collab_registry_publish',
      description: 'Register this session with the remote collaboration registry and start its heartbeat.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (_args, exec) => {
        const preset = sessionPresets.get(exec.agent.id) ?? PRESET
        const registered = await remoteRegistry.register({
          sessionId: exec.agent.id,
          preset,
          datasets: dataStore.listOwned(exec.agent.id).map(dataset => dataset.datasetName),
        })
        return JSON.stringify({
          sessionId: exec.agent.id,
          epoch: registered?.epoch ?? null,
          retryAfter: registered?.retryAfter ?? null,
        })
      },
    })
    registerTool({
      name: 'collab_registry_list',
      description: 'Discover sessions registered in the remote collaboration registry.',
      parameters: {
        type: 'object',
        properties: { skill: { type: 'string' }, label: { type: 'string' } },
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async args => JSON.stringify(await remoteRegistry.list({ skill: args?.skill, label: args?.label })),
    })
    registerTool({
      name: 'collab_registry_heartbeat',
      description: 'Renew the remote registry lease for this session.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (_args, exec) => JSON.stringify((await remoteRegistry.heartbeat(exec.agent.id)) ?? {}),
    })
    registerTool({
      name: 'collab_registry_unregister',
      description: 'Remove this session from the remote collaboration registry.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (_args, exec) => {
        await remoteRegistry.unregister(exec.agent.id)
        return JSON.stringify({ ok: true })
      },
    })
    registerTool({
      name: 'collab_registry_task',
      description: 'Dispatch a structured task to a registered session over the registry stream.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' }, task: { type: 'object' } },
        required: ['sessionId', 'task'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (args, exec) => {
        const result = await remoteRegistry.task(String(args.sessionId), args.task, exec.agent.id)
        recordRemoteTask(result.taskId, {
          sessionId: String(args.sessionId),
          requesterSessionId: exec.agent.id,
          direction: 'outbound',
          status: result.queued === true ? 'queued' : 'dispatched',
          instruction: typeof args.task?.instruction === 'string' ? args.task.instruction : undefined,
          title: typeof args.task?.title === 'string' ? args.task.title : undefined,
          deadline: args.task?.deadline,
        })
        return JSON.stringify(result)
      },
    })
    registerTool({
      name: 'collab_registry_task_report',
      description: 'Report the result of a remote task back to the registry.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          ok: { type: 'boolean' },
          summary: { type: 'string' },
          failureKind: { type: 'string' },
          artifacts: { type: 'array', items: { type: 'string' } },
        },
        required: ['taskId', 'ok'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (args, exec) => {
        requireSelf(exec)
        const result = await remoteRegistry.reportTask(String(args.taskId), args.ok === true, exec.agent.id, {
          summary: args.summary,
          artifacts: args.artifacts,
          failureKind: args.failureKind,
        })
        recordRemoteTask(String(args.taskId), { status: args.ok === true ? 'completed' : 'failed' })
        return JSON.stringify(result)
      },
    })
    registerTool({
      name: 'collab_registry_schedule',
      description: 'Select a registered session by dataset, skill, or namespace, then dispatch a task to it.',
      parameters: {
        type: 'object',
        properties: {
          dataset: { type: 'string' },
          skill: { type: 'string' },
          namespace: { type: 'string' },
          task: { type: 'object' },
        },
        required: ['task'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async (args, exec) => {
        const skill = typeof args.dataset === 'string' && args.dataset.length > 0 ? `dataset:${args.dataset}` : args.skill
        const listed = await remoteRegistry.list({ skill })
        const capacityOf = session => {
          const labels = session.card?.extensions?.labels ?? {}
          const value = Number(session.card?.extensions?.capacity ?? labels.capacity ?? 0)
          return Number.isFinite(value) ? value : 0
        }
        const candidates = (listed.sessions ?? [])
          .filter(session =>
            (typeof args.namespace !== 'string' || args.namespace.length === 0 || session.namespace === args.namespace))
          .sort((left, right) => {
            const remaining = (capacityOf(right) - Number(right.activeTasks ?? 0))
              - (capacityOf(left) - Number(left.activeTasks ?? 0))
            if (remaining !== 0) return remaining
            const heartbeat = (right.lastHeartbeat ?? 0) - (left.lastHeartbeat ?? 0)
            if (heartbeat !== 0) return heartbeat
            return String(left.sessionId).localeCompare(String(right.sessionId))
          })
        if (candidates.length === 0) throw new Error('no registered session matches the selector')
        const target = candidates[0]
        const result = await remoteRegistry.task(target.sessionId, args.task, exec.agent.id)
        recordRemoteTask(result.taskId, {
          sessionId: target.sessionId,
          requesterSessionId: exec.agent.id,
          direction: 'outbound',
          status: result.queued === true ? 'queued' : 'dispatched',
          instruction: typeof args.task?.instruction === 'string' ? args.task.instruction : undefined,
          title: typeof args.task?.title === 'string' ? args.task.title : undefined,
          deadline: args.task?.deadline,
        })
        return JSON.stringify({ ...result, sessionId: target.sessionId })
      },
    })
    registerTool({
      name: 'collab_registry_task_cancel',
      description: 'Ask the registry to cancel a dispatched remote task.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async args => {
        const result = await remoteRegistry.cancelTask(String(args.taskId))
        recordRemoteTask(String(args.taskId), { status: 'cancelled' })
        return JSON.stringify(result)
      },
    })
    registerTool({
      name: 'collab_registry_task_retry',
      description: 'Retry a failed or cancelled remote task as a new registry task.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async args => {
        const result = await retryRemoteTask(String(args.taskId), { force: true })
        if (result === undefined) throw new Error('remote task has no stored instruction to retry')
        return JSON.stringify(result)
      },
    })
    registerTool({
      name: 'collab_registry_task_result',
      description: 'Read the result of a task dispatched through the registry.',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
        required: ['taskId'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: registryWhen,
      execute: async args => JSON.stringify(await remoteRegistry.taskResult(String(args.taskId))),
    })
  }

  if (remoteData !== undefined) {
    const dataWhen = ({ agent }) => collabSessions.has(agent.id)
    registerTool({
      name: 'collab_data_remote_manifest',
      description: 'Read a published dataset manifest from the remote data gateway.',
      parameters: {
        type: 'object',
        properties: { datasetName: { type: 'string' }, version: { type: 'string' } },
        required: ['datasetName'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: dataWhen,
      execute: async args => JSON.stringify(await remoteData.manifest(String(args.datasetName), args?.version)),
    })
    registerTool({
      name: 'collab_data_remote_pull',
      description: 'Pull a published dataset version from the remote data gateway and verify its sha256.',
      parameters: {
        type: 'object',
        properties: {
          datasetName: { type: 'string' },
          version: { type: 'string' },
          dest: { type: 'string', description: 'Destination under the configured remote data root.' },
        },
        required: ['datasetName'],
        additionalProperties: false,
      },
      output: TEXT_OUTPUT,
      when: dataWhen,
      execute: async args => {
        const root = remoteDataRoot
        const requested = typeof args?.dest === 'string' && args.dest.length > 0
          ? path.resolve(root, args.dest)
          : path.join(root, String(args.datasetName))
        if (requested !== root && !requested.startsWith(`${root}${path.sep}`)) {
          throw new Error('remote data destination must stay under the configured remote data root')
        }
        return JSON.stringify(await remoteData.pull(String(args.datasetName), {
          version: args?.version,
          dest: requested,
        }))
      },
    })
  }

  ctx.effect(() => () => {
    for (const timer of remoteTaskPollers.values()) clearInterval(timer)
    remoteTaskPollers.clear()
    for (const timer of remoteTaskTimers.values()) clearTimeout(timer)
    remoteTaskTimers.clear()
    for (const timer of requestTimers.values()) clearTimeout(timer)
    requestTimers.clear()
    for (const timer of executionTimers.values()) clearTimeout(timer)
    executionTimers.clear()
    void remoteRegistry?.close()
  }, 'collab:request-timeouts')

  ctx.effect(() => {
    const timer = setInterval(() => { sandboxHealth({ prune: true }) }, 60_000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'collab:sandbox-prune')

  ctx.effect(() => {
    const timer = setInterval(() => { void flushNotices() }, 5000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'collab:notice-outbox')

  const pruneInvalidCollabState = () => {
    const invalid = (sessionId) => {
      const entry = sessionDirectory.get(sessionId)
      if (entry === undefined) return false
      if (entry.metadataReady === true) return entry.preset !== PRESET && entry.preset !== SUPERVISOR
      const legacy = registry.get(sessionId)?.preset
      return typeof legacy === 'string' && legacy !== PRESET && legacy !== SUPERVISOR
    }
    for (const grant of auth.listGrants()) {
      if (!invalid(grant.from) && !invalid(grant.to)) continue
      try {
        auth.revoke(grant.from, grant.to)
        audit.append('authorization.pruned', { from: grant.from, to: grant.to, reason: 'invalid-preset' })
      } catch (error) { warn(`could not prune invalid grant ${grant.from} -> ${grant.to}: ${describeError(error)}`) }
    }
    for (const relationship of relationships.list()) {
      if (!invalid(relationship.worker)) continue
      try {
        relationships.remove(relationship.supervisor, relationship.worker)
        audit.append('relationship.pruned', { supervisor: relationship.supervisor, worker: relationship.worker, reason: 'invalid-preset' })
      } catch (error) { warn(`could not prune invalid relationship: ${describeError(error)}`) }
    }
  }

  installPerSessionSandbox()
  try { tasks.migrate() } catch (error) { warn(`task state migration failed: ${describeError(error)}`) }
  try { requests.migrate() } catch (error) { warn(`request state migration failed: ${describeError(error)}`) }
  refreshRegistry()
  pruneInvalidCollabState()
  reconcileRequestProjectBindings()
  pruneDeliveryAliases()
  sweepRequestTimeouts()
  sweepExecutionDeadlines()
  void flushNotices()
  for (const entry of registry.list()) {
    try { migrateSessionArchive(entry.workdir) } catch (error) { warn(`archive migration failed for ${entry.sessionId}: ${describeError(error)}`) }
  }
  for (const agent of ctx.agents.list()) void setupAgent(agent)
  const cleanupArchivedSession = (sessionId, eventName = 'session.archived') => {
    if (!isSessionId(sessionId)) return
    const known = registry.get(sessionId) !== undefined || collabSessions.has(sessionId)
    if (!known) return
    const rels = [
      ...relationships.listForSupervisor(sessionId),
      ...relationships.listForWorker(sessionId),
    ]
    for (const rel of rels) {
      try { relationships.remove(rel.supervisor, rel.worker) } catch { /* best effort */ }
      try { releaseDeliverySandbox(rel.worker, deliveryRoot(rel.taskId)) } catch { /* best effort */ }
    }
    for (const grant of auth.listGrants().filter(grant => grant.from === sessionId || grant.to === sessionId)) {
      try { auth.revokeGrant(grant.from, grant.to) } catch { /* best effort */ }
    }
    for (const request of requests.list()) {
      if (request.requester !== sessionId && request.supervisor !== sessionId) continue
      if (request.status !== 'pending' && request.status !== 'accepted') continue
      try {
        requests.cancel(request.id, request.requester)
        clearRequestTimer(request.id)
        clearExecutionTimer(request.id)
        if (request.taskId !== null) {
          cancelBoundTask(tasks, request.taskId, worker => releaseDeliverySandbox(worker, deliveryRoot(request.taskId)))
        }
      } catch { /* best effort */ }
    }
    for (const subtask of tasks.listForWorker(sessionId)) {
      if (['done', 'failed', 'cancelled'].includes(subtask.status)) continue
      try { tasks.cancel(subtask.id) } catch { /* best effort */ }
    }
    for (const task of tasks.listTasks(sessionId)) {
      if (task.status !== 'open') continue
      try { cancelBoundTask(tasks, task.id, worker => releaseDeliverySandbox(worker, deliveryRoot(task.id))) } catch { /* best effort */ }
    }
    if (eventName === 'session.archived') {
      const entry = registry.get(sessionId)
      if (entry !== undefined) {
        try { registry.upsert({ ...entry, archived: true }) } catch { /* best effort */ }
      }
    } else {
      // Tombstone before removing so scanWorkspaces cannot re-add the leftover
      // .dsh-collab/sessions/<id>/session.json on the next refresh.
      try { registry.ignoreMany([sessionId]) } catch { /* best effort */ }
      try { registry.remove(sessionId) } catch { /* best effort */ }
    }
    collabSessions.delete(sessionId)
    void remoteRegistry?.unregister(sessionId)
    try { audit.append(eventName, { sessionId }) } catch { /* best effort */ }
  }

  ctx.on('workspace/session-archived', (request) => {
    try { cleanupArchivedSession(request?.sessionId) } catch (error) { warn(`could not clean archived session ${String(request?.sessionId)}: ${describeError(error)}`) }
  })

  ctx.on('workspace/session-unarchiving', (request) => {
    const sessionId = request?.sessionId
    if (!isSessionId(sessionId)) return
    restoreCollabRegistry(sessionId)
    // A live Agent keeps running across archive/unarchive (archive only
    // cancels its turn), so re-register explicitly instead of waiting for an
    // agent/created event that will not fire for this instance.
    const agent = ctx.agents.get(sessionId)
    if (agent !== undefined && remoteRegistry !== undefined) void setupAgent(agent)
  })

  ctx.on('api-session/added', (summary) => {
    const sessionId = summary?.sessionId
    if (!isSessionId(sessionId)) return
    const archived = archivedSessionIds()
    if (archived !== undefined && !archived.has(sessionId)) restoreCollabRegistry(sessionId)
  })

  ctx.on('api-session/added', () => { void hydrateDirectory() })

  ctx.on('api-session/removed', (sessionId) => {
    const workspaces = ctx.get('workspaceRegistry')
    if (workspaces === undefined) return
    let known
    try { known = new Set(workspaces.list().flatMap(workspace => workspace.sessionIds)) } catch { return }
    if (known.size === 0 || known.has(sessionId)) return
    try { cleanupArchivedSession(sessionId, 'session.removed') } catch (error) { warn(`could not clean removed session ${String(sessionId)}: ${describeError(error)}`) }
  })

  function archivedSessionIds() {
    const domain = ctx.get('storageDomain')?.get?.('workspace')
    try {
      const global = domain?.global?.get?.()
      if (Array.isArray(global?.archivedSessionIds)) return new Set(global.archivedSessionIds)
    } catch { /* diagnostic surface unavailable */ }
    return undefined
  }
  const restoreCollabRegistry = (sessionId) => {
    registry.unignore?.([sessionId])
    let entry = registry.get(sessionId)
    if (entry === undefined) {
      try { refreshRegistry() } catch { /* best effort */ }
      entry = registry.get(sessionId)
    }
    if (entry === undefined) return
    if (entry.archived === true) {
      try { registry.upsert({ ...entry, archived: false }) } catch { /* best effort */ }
    }
  }
  const syncArchivedFlags = () => {
    const archived = archivedSessionIds()
    if (archived === undefined) return
    for (const entry of registry.list()) {
      if (archived.has(entry.sessionId) && entry.archived !== true) {
        try { cleanupArchivedSession(entry.sessionId, 'session.archived') } catch { /* best effort */ }
      } else if (!archived.has(entry.sessionId) && entry.archived === true) {
        restoreCollabRegistry(entry.sessionId)
      }
    }
  }

  const reconcileCollabRegistry = (currentSessionId) => {
    const workspaces = ctx.get('workspaceRegistry')
    if (workspaces === undefined) return
    let known
    try { known = new Set(workspaces.list().flatMap(workspace => workspace.sessionIds)) } catch { return }
    const archived = archivedSessionIds()
    if (known.size === 0 && archived === undefined) return
    for (const entry of registry.list()) {
      if (entry.sessionId === currentSessionId) continue
      const liveSession = ctx.get('sessions')?.get?.(entry.sessionId)
      const livePreset = liveSession === undefined ? undefined : ctx.get('agentPresets')?.presetForSession?.(liveSession)
      if (livePreset !== undefined && !COLLAB_PRESETS.has(livePreset)) {
        try { cleanupArchivedSession(entry.sessionId, 'session.preset.changed') } catch { /* best effort */ }
        continue
      }
      if (collabSessions.has(entry.sessionId) || ctx.agents.get(entry.sessionId) !== undefined) continue
      if (archived?.has(entry.sessionId) === true) {
        try { cleanupArchivedSession(entry.sessionId, 'session.archived') } catch { /* best effort */ }
        continue
      }
      if (archived !== undefined && entry.archived === true) restoreCollabRegistry(entry.sessionId)
      if (known.size > 0 && !known.has(entry.sessionId)) {
        try { cleanupArchivedSession(entry.sessionId, 'session.orphaned') } catch { /* best effort */ }
      }
    }
  }

  ctx.on('agent/created', async ({ agent }) => {
    await setupAgent(agent)
    refreshAgentTools(agent)
    reconcileCollabRegistry(agent.id)
    void hydrateDirectory()
  })
  ctx.on('agent/disposed', ({ agent }) => {
    void remoteRegistry?.unregister(agent.id)
    sandboxDeliveryRoots.delete(agent.id)
    sandboxReadRoots.delete(agent.id)
    collabSessions.delete(agent.id)
    sessionPresets.delete(agent.id)
    disposePrompt(agent.id)
  })
  ctx.on('agent-preset/selected', async (sessionId, selected) => {
    sessionDirectory.updatePreset(sessionId, selected)
    if (COLLAB_PRESETS.has(selected)) {
      const agent = ctx.agents.get(sessionId)
      if (agent !== undefined) {
        await setupAgent(agent, { force: true, preset: selected })
        refreshAgentTools(agent)
      }
      return
    }
    cleanupArchivedSession(sessionId, 'session.preset.changed')
    void remoteRegistry?.unregister(sessionId)
    collabSessions.delete(sessionId)
    sessionPresets.delete(sessionId)
    disposePrompt(sessionId)
    refreshAllAgentTools()
  })
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'tool/call') return
    const callId = event.data?.callId
    const turn = event.data?.turn
    if (typeof callId !== 'string' || typeof turn !== 'number') return
    callTurns.set(callId, { sessionId: session.id, turn })
    if (callTurns.size > 2000) {
      const oldest = callTurns.keys().next().value
      if (oldest !== undefined) callTurns.delete(oldest)
    }
  })

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'session/title') return
    const entry = registry.get(session.id)
    if (entry === undefined) return
    const title = event.data?.title
    if (typeof title === 'string' && title.length > 0) {
      sessionDirectory.updateTitle(session.id, title, event.seq)
    }
  })

  ctx.effect(() => () => {
    for (const sessionId of [...promptFibers.keys()]) disposePrompt(sessionId)
    collabSessions.clear()
  }, 'collab:agent-registrations')
}

export { SUBDIR, SessionRegistry }
