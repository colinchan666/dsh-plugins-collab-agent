import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { apply } from '../index.js'
import { RelationshipStore } from '../lib/relationships.js'

const PRESET = 'collab'
const A = 'session-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'session-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const PLAIN = 'session-cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const D = 'session-dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const E = 'session-eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function openParentTask(harness, supervisor, title = 'Parent task') {
  const open = harness.tools.find(entry => entry.definition.name === 'collab_task_open')
  return JSON.parse(open.definition.execute({ title }, { agent: supervisor })).task.taskId
}

/** Minimal Cordis-shaped surface used by index.js. */
function fakeHarness(workspace) {
  const handlers = new Map()
  const live = new Map()
  const services = new Map()
  const tools = []
  const guards = []
  const effects = []
  const prompts = new Map()
  const workspaces = { created: [], attached: [] }
  const commands = []
  const workspaceRegistry = {
    list: () => [],
    async create(path, title) {
      workspaces.created.push({ path, title })
      return {
        workspaceId: 'ws-collab',
        path,
        title,
        attachSession: async sessionId => { workspaces.attached.push(sessionId) },
      }
    },
  }
  const ctx = {
    logger: { warn: () => {} },
    commands: {
      register(definition) { commands.push(definition); return () => {} },
    },
    get(name) {
      if (services.has(name)) return services.get(name)
      return name === 'workspaceRegistry' ? workspaceRegistry : undefined
    },
    provide(name, value) {
      services.set(name, value)
      return () => { services.delete(name) }
    },
    on(event, listener) {
      handlers.set(event, [...(handlers.get(event) ?? []), listener])
    },
    effect(factory) {
      const disposer = factory()
      effects.push(disposer)
    },
    workingDirectory: {
      defaultDirectory: workspace,
      get: session => session.currentCwd,
      async set(agent, directory) {
        agent.session.currentCwd = directory
        return directory
      },
    },
    agents: {
      list: () => [...live.values()],
      get: id => live.get(id),
    },
    tools: {
      register(definition, options = {}) {
        tools.push({ definition, options })
        return () => {}
      },
      guard(guard) {
        guards.push(guard)
        return () => {}
      },
    },
  }
  const emit = async (event, ...args) => {
    for (const listener of handlers.get(event) ?? []) await listener(...args)
  }
  const makeAgent = (id, preset, cwd = workspace) => {
    const session = {
      id,
      header: { id, cwd, agentPreset: preset, isSeeded: false },
      currentCwd: cwd,
    }
    const sessions = []
    const agent = {
      id,
      session,
      ctx: {
        inject(_services, callback) {
          callback({
            systemPrompt: {
              section(section) {
                sessions.push(section)
                return () => {}
              },
              getSectionOrder: () => 2800,
            },
          })
          return { dispose: async () => {} }
        },
      },
    }
    prompts.set(id, sessions)
    live.set(id, agent)
    return agent
  }
  return { ctx, emit, makeAgent, tools, guards, effects, prompts, live, workspaces, commands }
}

test('agent/created prepares the layout, moves the cwd, and registers gated tools', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-host-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    const sandboxPolicy = {
      resolve: () => ({ mode: 'workspace-write', workspaceRoot: workspace }),
      registerWritableRoot: () => () => {},
    }
    harness.ctx.provide('sandboxPolicy', sandboxPolicy)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    const plain = harness.makeAgent(PLAIN, 'standard')
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    await harness.emit('agent/created', { agent: plain, source: 'startup' })

    const workdirA = path.join(workspace, '.dsh-collab', 'sessions', A)
    const workdirB = path.join(workspace, '.dsh-collab', 'sessions', B)
    for (const workdir of [workdirA, workdirB]) {
      assert.deepEqual(fs.readdirSync(workdir).sort(), ['comm', 'private', 'session.json'])
    }
    assert.equal(a.session.currentCwd, workdirA)
    assert.equal(b.session.currentCwd, workdirB)
    assert.equal(plain.session.currentCwd, workspace)
    assert.equal(sandboxPolicy.resolve({ session: a.session }).workspaceRoot, workdirA)
    assert.equal(sandboxPolicy.resolve({ session: plain.session }).workspaceRoot, workspace)

    assert.equal(harness.tools.length, 68)
    assert.ok(harness.tools.some(entry => entry.definition.name === 'collab_data_history'))
    const doctor = harness.tools.find(entry => entry.definition.name === 'collab_doctor')
    assert.ok(doctor)
    const doctorOutput = JSON.parse(doctor.definition.execute({}, { agent: a }))
    assert.equal(typeof doctorOutput.registry, 'number')
    assert.equal(typeof doctorOutput.invalidGrants, 'number')
    assert.equal(typeof doctorOutput.ghosts.blank, 'number')
    assert.equal(typeof doctorOutput.package.version, 'string')
    assert.equal(typeof doctorOutput.data.datasets, 'number')
    assert.equal(typeof doctorOutput.runtime.platform, 'string')
    assert.ok(Array.isArray(doctorOutput.sandbox.missingRoots))
    for (const name of ['collab_info', 'collab_peers', 'collab_send', 'collab_inbox']) {
      const entry = harness.tools.find(tool => tool.definition.name === name)
      assert.equal(entry.options.when({ agent: a }), true, name)
      assert.equal(entry.options.when({ agent: plain }), false, name)
    }
    const prompt = harness.prompts.get(A)[0]
    assert.ok(prompt.text().includes(workdirA))
    assert.ok(prompt.text().includes('collab_send'))
    assert.ok(harness.guards[0]({
      agent: plain,
      name: 'write',
      arguments: { path: path.join(root, 'shared', 'project-test', 'artifacts', 'x.txt') },
    }))
    const admin = harness.ctx.get('collabAdmin')
    assert.throws(() => admin.authorize('session-unknown', A), /known collaboration sessions/u)
    const registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'))
    assert.deepEqual(Object.keys(registry.sessions).sort(), [A, B])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab-base persists a per-session base prompt and injects it into the prompt', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-base-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    const command = harness.commands.find(entry => entry.name === 'collab-base')
    assert.ok(command)
    const basePrompt = '你是代码审查员。只审查，不修改文件；回答使用中文。'
    const encoded = Buffer.from(basePrompt, 'utf8').toString('base64')
    const set = await command.handler({ agent: a, rawInput: ` set ${encoded}`, attachments: [], signal: new AbortController().signal })
    assert.equal(JSON.parse(set.text).basePrompt, basePrompt)
    const get = await command.handler({ agent: a, rawInput: ' get', attachments: [], signal: new AbortController().signal })
    assert.equal(JSON.parse(get.text).basePrompt, basePrompt)
    const prompt = harness.prompts.get(A)[0]
    assert.match(prompt.text(), /你是代码审查员/)
    const meta = JSON.parse(fs.readFileSync(path.join(workspace, '.dsh-collab', 'sessions', A, 'session.json'), 'utf8'))
    assert.equal(meta.basePrompt, basePrompt)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a supervisor links a worker, assigns a task, and the worker completes it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-supervisor-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    assert.match(harness.prompts.get(A)[0].text(), /SUPERVISOR/)
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    assert.ok(link)
    const payload = Buffer.from(JSON.stringify({
      capability: { name: 'test-worker', description: 'runs a test task' },
      offer: true,
    }), 'utf8').toString('base64')
    const linked = await link.handler({
      agent: supervisor,
      rawInput: `link ${B} ${payload}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(linked.kind, 'success')
    const capabilities = harness.tools.find(entry => entry.definition.name === 'collab_capabilities')
    const sessionFile = path.join(worker.session.currentCwd, 'session.json')
    fs.writeFileSync(sessionFile, JSON.stringify({ basePrompt: 'live capability v1' }))
    const liveOne = capabilities.definition.execute({}, { agent: supervisor })
    assert.match(liveOne, /live capability v1/u)
    assert.match(liveOne, /source=live/u)
    const pin = await link.handler({
      agent: supervisor,
      rawInput: `pin ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(pin.kind, 'success')
    fs.writeFileSync(sessionFile, JSON.stringify({ basePrompt: 'live capability v2' }))
    const pinned = capabilities.definition.execute({}, { agent: supervisor })
    assert.match(pinned, /live capability v1/u)
    assert.match(pinned, /source=override/u)
    assert.match(pinned, /changed=yes/u)
    const useLive = await link.handler({
      agent: supervisor,
      rawInput: `live ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(useLive.kind, 'success')
    const liveTwo = capabilities.definition.execute({}, { agent: supervisor })
    assert.match(liveTwo, /live capability v2/u)
    assert.match(liveTwo, /source=live/u)
    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_task_assign')
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_task_accept')
    const complete = harness.tools.find(entry => entry.definition.name === 'collab_task_complete')
    const result = harness.tools.find(entry => entry.definition.name === 'collab_task_result')
    assert.ok(create && assign && accept && complete && result)
    assert.equal(create.options.when({ agent: supervisor }), true)
    assert.equal(create.options.when({ agent: worker }), false)
    assert.equal(accept.options.when({ agent: worker }), true)
    assert.equal(accept.options.when({ agent: supervisor }), false)
    assert.equal(harness.tools.find(entry => entry.definition.name === 'collab_send').options.when({ agent: worker }), true)
    await harness.emit('session/event', supervisor.session, {
      type: 'tool/call',
      data: { callId: 'call-create', turn: 4 },
    })
    const parentTaskId = openParentTask(harness, supervisor)
    const created = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Test task', instruction: 'Do the test', acceptance: 'Done' },
      { agent: supervisor, callId: 'call-create' },
    ))
    const taskId = created.subtask.id
    assert.equal(created.subtask.createdTurn, 4)
    await harness.emit('session/event', supervisor.session, {
      type: 'tool/call',
      data: { callId: 'call-assign', turn: 5 },
    })
    const assigned = await assign.definition.execute(
      { taskId, worker: B },
      { agent: supervisor, callId: 'call-assign' },
    )
    assert.match(assigned, /assigned:/)
    const accepted = JSON.parse(accept.definition.execute({ taskId }, { agent: worker }))
    assert.equal(accepted.status, 'accepted')
    const completed = await complete.definition.execute(
      { taskId, summary: 'done' },
      { agent: worker },
    )
    assert.match(completed, /completed:/)
    const detail = JSON.parse(result.definition.execute({ taskId }, { agent: supervisor }))
    assert.equal(detail.status, 'done')
    assert.equal(detail.createdTurn, 4)
    assert.equal(detail.assignedTurn, 5)
    assert.equal(detail.result.summary, 'done')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a requester asks a supervisor and gets decomposed work', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-request-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const payload = Buffer.from(JSON.stringify({
      capability: { name: 'test-worker', description: 'runs a test task' },
      offer: true,
      request: true,
    }), 'utf8').toString('base64')
    const linked = await link.handler({
      agent: supervisor,
      rawInput: `link ${B} ${payload}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(linked.kind, 'success')
    const submit = harness.tools.find(entry => entry.definition.name === 'collab_request_submit')
    const requests = harness.tools.find(entry => entry.definition.name === 'collab_requests')
    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_task_assign')
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_request_accept')
    const reject = harness.tools.find(entry => entry.definition.name === 'collab_request_reject')
    assert.ok(submit && requests && create && assign && accept && reject)
    assert.equal(submit.options.when({ agent: worker }), true)
    assert.equal(submit.options.when({ agent: supervisor }), false)
    assert.equal(accept.options.when({ agent: supervisor }), true)
    assert.equal(accept.options.when({ agent: worker }), false)
    const submitted = JSON.parse(await submit.definition.execute(
      { title: 'Need a report', requirement: 'Produce a short report' },
      { agent: worker },
    ))
    const requestId = submitted.request.id
    assert.equal(submitted.request.status, 'pending')
    const inbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox')
    assert.match(inbox.definition.execute({}, { agent: supervisor }), /kind: request/u)
    const pending = JSON.parse(requests.definition.execute({ status: 'pending' }, { agent: supervisor }))
    assert.equal(pending.length, 1)
    assert.equal(pending[0].id, requestId)
    const parentTaskId = openParentTask(harness, supervisor, 'Report')
    const created = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Report', instruction: 'Produce the report' },
      { agent: supervisor },
    ))
    await assign.definition.execute(
      { taskId: created.taskId, subtaskId: created.subtask.id, worker: B },
      { agent: supervisor },
    )
    const accepted = JSON.parse(await accept.definition.execute(
      { requestId, taskId: created.taskId, response: 'Accepted' },
      { agent: supervisor },
    ))
    assert.equal(accepted.request.status, 'accepted')
    assert.equal(accepted.request.taskId, created.taskId)
    assert.equal(accepted.tasks.length, 1)
    const own = JSON.parse(requests.definition.execute({}, { agent: worker }))
    assert.equal(own[0].status, 'accepted')
    const second = JSON.parse(await submit.definition.execute(
      { title: 'Need another report', requirement: 'A second report' },
      { agent: worker },
    ))
    const rejected = JSON.parse(await reject.definition.execute(
      { requestId: second.request.id, reason: 'missing report-writing capability' },
      { agent: supervisor },
    ))
    assert.equal(rejected.request.status, 'rejected')
    assert.equal(rejected.request.reason, 'missing report-writing capability')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('an ordinary authorized peer can submit a request without an offer', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-ordinary-request-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), executionTimeoutMs: 200 })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    const requester = harness.makeAgent(E, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    await harness.emit('agent/created', { agent: requester, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const payload = Buffer.from(JSON.stringify({
      capability: { name: 'worker', description: 'does tasks' },
      offer: true,
    }), 'utf8').toString('base64')
    await link.handler({
      agent: supervisor,
      rawInput: `link ${B} ${payload}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const auth = harness.commands.find(entry => entry.name === 'collab-auth')
    await auth.handler({
      agent: requester,
      rawInput: `authorize ${A} ${E}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const submit = harness.tools.find(entry => entry.definition.name === 'collab_request_submit')
    const requests = harness.tools.find(entry => entry.definition.name === 'collab_requests')
    assert.equal(submit.options.when({ agent: requester }), true)
    const submitted = JSON.parse(await submit.definition.execute(
      { title: 'Ordinary request', requirement: 'Do the work' },
      { agent: requester },
    ))
    assert.equal(submitted.request.requester, E)
    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_task_assign')
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_request_accept')
    const parentTaskId = openParentTask(harness, supervisor, 'Ordinary request')
    const created = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Task from ordinary request', instruction: 'Do it' },
      { agent: supervisor },
    ))
    await assign.definition.execute({ taskId: created.subtask.id, worker: B }, { agent: supervisor })
    const accepted = JSON.parse(await accept.definition.execute(
      { requestId: submitted.request.id, taskId: created.taskId },
      { agent: supervisor },
    ))
    assert.equal(accepted.request.status, 'accepted')
    assert.equal(accepted.request.requester, E)
    const requesterView = JSON.parse(requests.definition.execute({}, { agent: requester }))
    assert.equal(requesterView[0].status, 'accepted')
    assert.equal(requesterView[0].projectId, undefined)
    assert.equal(requesterView[0].taskIds, undefined)
    const requesterInbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox').definition.execute({}, { agent: requester })
    assert.match(requesterInbox, /kind: request/u)
    assert.doesNotMatch(requesterInbox, /projectId|taskId/u)
    await new Promise(resolve => setTimeout(resolve, 300))
    const overdueView = JSON.parse(requests.definition.execute({}, { agent: requester }))
    assert.equal(overdueView[0].status, 'accepted')
    assert.equal(overdueView[0].overdue, true)
    const overdueInbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox')
      .definition.execute({}, { agent: requester })
    assert.match(overdueInbox, /request-overdue/u)
    const heartbeat = harness.tools.find(entry => entry.definition.name === 'collab_request_heartbeat')
    const progressed = JSON.parse(await heartbeat.definition.execute(
      { requestId: submitted.request.id, note: 'still working', extendByMs: 5000 },
      { agent: supervisor },
    ))
    assert.notEqual(progressed.request.overdue, true)
    assert.ok(progressed.request.executionDeadlineAt > Date.now())
    const progressInbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox')
      .definition.execute({}, { agent: requester })
    assert.match(progressInbox, /request-progress/u)
    const completeTask = harness.tools.find(entry => entry.definition.name === 'collab_task_complete')
    await completeTask.definition.execute({ taskId: created.subtask.id, summary: 'done' }, { agent: worker })
    const closeTask = harness.tools.find(entry => entry.definition.name === 'collab_task_close')
    closeTask.definition.execute({ taskId: created.taskId }, { agent: supervisor })
    const deliver = harness.tools.find(entry => entry.definition.name === 'collab_request_deliver')
    await assert.rejects(
      deliver.definition.execute({ requestId: submitted.request.id }, { agent: supervisor }),
      /no artifacts/u,
    )
    const deliveryDir = path.join(root, 'shared', created.taskId, 'artifacts')
    fs.mkdirSync(deliveryDir, { recursive: true })
    fs.writeFileSync(path.join(deliveryDir, 'artifact.md'), 'artifact')
    const guard = harness.guards[0]
    assert.ok(guard({ agent: requester, name: 'read', arguments: { path: path.join(deliveryDir, 'artifact.md') } }))
    assert.ok(guard({ agent: requester, name: 'write', arguments: { path: path.join(deliveryDir, 'x.md') } }))
    const firstDelivery = JSON.parse(await deliver.definition.execute({ requestId: submitted.request.id }, { agent: supervisor }))
    assert.equal(firstDelivery.alreadyDelivered, undefined)
    assert.equal(guard({ agent: requester, name: 'read', arguments: { path: path.join(deliveryDir, 'artifact.md') } }), undefined)
    const aliasArtifact = path.join(root, 'shared', '.deliveries', firstDelivery.deliveryId, 'artifacts', 'artifact.md')
    assert.equal(guard({ agent: requester, name: 'read', arguments: { path: aliasArtifact } }), undefined)
    const deliveredInbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox')
      .definition.execute({}, { agent: requester })
    assert.match(deliveredInbox, /request-delivered/u)
    assert.doesNotMatch(deliveredInbox, /project-[0-9a-f]/u)
    const afterDelivery = JSON.parse(requests.definition.execute({}, { agent: requester }))
    assert.equal(afterDelivery[0].status, 'delivered')
    assert.ok(afterDelivery[0].delivery?.deliveryId)
    const secondDelivery = JSON.parse(await deliver.definition.execute({ requestId: submitted.request.id }, { agent: supervisor }))
    assert.equal(secondDelivery.alreadyDelivered, true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a pending request expires and notifies the requester', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-request-timeout-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), requestTimeoutMs: 150 })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const requester = harness.makeAgent(E, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: requester, source: 'startup' })
    const auth = harness.commands.find(entry => entry.name === 'collab-auth')
    await auth.handler({
      agent: requester,
      rawInput: `authorize ${A} ${E}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const submit = harness.tools.find(entry => entry.definition.name === 'collab_request_submit')
    const submitted = JSON.parse(await submit.definition.execute(
      { title: 'Timeout request', requirement: 'Do it later' },
      { agent: requester },
    ))
    assert.ok(submitted.request.expiresAt > Date.now() - 1000)
    await new Promise(resolve => setTimeout(resolve, 300))
    const requests = harness.tools.find(entry => entry.definition.name === 'collab_requests')
    const view = JSON.parse(requests.definition.execute({}, { agent: requester }))
    assert.equal(view[0].status, 'expired')
    assert.match(view[0].reason, /did not respond/u)
    const inbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox')
      .definition.execute({}, { agent: requester })
    assert.match(inbox, /request-expired/u)
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_request_accept')
    await assert.rejects(
      accept.definition.execute({ requestId: submitted.request.id, taskId: 'task-timeout' }, { agent: supervisor }),
      /expired/u,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('communication is role-agnostic after bilateral authorization', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-communication-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    const ordinary = harness.makeAgent(E, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    await harness.emit('agent/created', { agent: ordinary, source: 'startup' })
    supervisor.status = 'running'
    supervisor.steer = () => {}
    worker.status = 'running'
    worker.steer = () => {}
    ordinary.status = 'running'
    ordinary.steer = () => {}
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const payload = Buffer.from(JSON.stringify({
      capability: { name: 'test-worker', description: 'runs a test task' },
      offer: true,
    }), 'utf8').toString('base64')
    await link.handler({
      agent: supervisor,
      rawInput: `link ${B} ${payload}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const auth = harness.commands.find(entry => entry.name === 'collab-auth')
    for (const pair of [[A, E], [B, E]]) {
      const result = await auth.handler({
        agent: ordinary,
        rawInput: `authorize ${pair[0]} ${pair[1]}`,
        attachments: [],
        signal: new AbortController().signal,
      })
      assert.equal(result.kind, 'success')
    }
    const send = harness.tools.find(entry => entry.definition.name === 'collab_send')
    assert.equal(send.options.when({ agent: supervisor }), true)
    assert.equal(send.options.when({ agent: worker }), true)
    assert.equal(send.options.when({ agent: ordinary }), true)
    const call = (agent, target, message) => send.definition.execute(
      { target, message },
      { agent, name: 'collab_send', arguments: { target, message } },
    )
    assert.match(await call(ordinary, A, 'requirement from ordinary'), /sent:/)
    assert.match(await call(supervisor, E, 'request received'), /sent:/)
    assert.match(await call(worker, E, 'chat from worker'), /sent:/)
    const outbox = path.join(ordinary.session.currentCwd, 'comm', A, 'outbox')
    const file = fs.readdirSync(outbox).find(name => name.endsWith('.json'))
    assert.ok(file)
    const message = JSON.parse(fs.readFileSync(path.join(outbox, file), 'utf8'))
    assert.equal(message.kind, 'chat')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a worker can write only its delivery subdirectory, and only while the project is open', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-delivery-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const payload = Buffer.from(JSON.stringify({
      capability: { name: 'delivery-test' },
      offer: true,
    }), 'utf8').toString('base64')
    await link.handler({ agent: supervisor, rawInput: `link ${B} ${payload}`, attachments: [], signal: new AbortController().signal })
    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_task_assign')
    const close = harness.tools.find(entry => entry.definition.name === 'collab_task_close')
    const parentTaskId = openParentTask(harness, supervisor, 'Delivery task')
    const created = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Delivery task', instruction: 'write a file', acceptance: 'file exists' },
      { agent: supervisor },
    ))
    const taskId = created.subtask.id
    const assigned = await assign.definition.execute({ taskId, worker: B }, { agent: supervisor })
    const deliveryDir = /deliveryDir: (.+)/.exec(assigned)?.[1]
    assert.ok(deliveryDir)
    const listTasks = harness.tools.find(entry => entry.definition.name === 'collab_tasks')
    assert.match(listTasks.definition.execute({}, { agent: worker }), new RegExp(taskId, 'u'))
    assert.match(listTasks.definition.execute({ status: 'assigned' }, { agent: supervisor }), new RegExp(taskId, 'u'))
    const guard = harness.guards[0]
    assert.equal(guard({ agent: worker, name: 'write', arguments: { path: path.join(deliveryDir, 'result.md') } }), undefined)
    fs.mkdirSync(deliveryDir, { recursive: true })
    fs.writeFileSync(path.join(deliveryDir, 'result.md'), 'delivered')
    assert.ok(guard({ agent: worker, name: 'write', arguments: { path: path.join(path.dirname(deliveryDir), 'adhoc.md') } }))
    const sessions = path.join(workspace, '.dsh-collab', 'sessions')
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: `cd ${sessions} && cat ${A}/private/secret.txt` } }))
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: `cat ${sessions}/*/private/*` } }))
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: `echo pwn > ${path.join(workspace, 'pwn.txt')}` } }))
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: 'cp result.md /tmp/exfil.txt' } }))
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: 'cd /tmp && echo pwn > escaped.txt' } }))
    assert.equal(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: 'echo ok > result2.md' } }), undefined)
    assert.equal(guard({ agent: worker, name: 'bash', arguments: { workdir: deliveryDir, command: `shasum -a 256 ${deliveryDir}/result.md` } }), undefined)
    assert.equal(guard({ agent: worker, name: 'pwsh', arguments: { workdir: deliveryDir, command: 'Set-Content -Path result3.md -Value ok' } }), undefined)
    assert.ok(guard({ agent: worker, name: 'pwsh', arguments: { workdir: deliveryDir, command: 'Set-Content -Path ../../pwn.txt -Value ok' } }))
    assert.ok(guard({ agent: worker, name: 'pwsh', arguments: { workdir: deliveryDir, command: `Get-Content ${path.join(sessions, A, 'private', 'secret.txt')}` } }))
    assert.equal(guard({ agent: worker, name: 'pwsh', arguments: { workdir: deliveryDir, command: `Get-FileHash ${deliveryDir}/result.md` } }), undefined)
    assert.ok(guard({ agent: worker, name: 'apply_patch', arguments: { input: `*** Begin Patch\n*** Add File: ${path.join(workspace, 'pwn.js')}\n+alert(1)\n*** End Patch` } }))
    assert.equal(guard({ agent: worker, name: 'apply_patch', arguments: { input: `*** Begin Patch\n*** Add File: ${path.join(deliveryDir, 'new.md')}\n+ok\n*** End Patch` } }), undefined)
    worker.session.currentCwd = deliveryDir
    assert.equal(guard({ agent: worker, name: 'write', arguments: { path: path.join(sessions, B, 'private', 'own.txt') } }), undefined)
    const supervisorPrivate = path.join(sessions, A, 'private')
    fs.mkdirSync(supervisorPrivate, { recursive: true })
    const secret = path.join(supervisorPrivate, 'secret.txt')
    fs.writeFileSync(secret, 'secret')
    const symlinkPath = path.join(deliveryDir, 'link-to-private.txt')
    try {
      fs.symlinkSync(secret, symlinkPath, 'file')
      assert.ok(guard({ agent: worker, name: 'read', arguments: { path: symlinkPath } }))
    } catch { /* platforms without symlinks */ }
    const manifestTool = harness.tools.find(entry => entry.definition.name === 'collab_delivery_manifest')
    const createTool = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    assert.throws(() => createTool.definition.execute(
      { title: 'Copy out', instruction: `复制到 ${path.join(root, 'shared', 'adhoc')}` },
      { agent: supervisor },
    ), /copy-out/u)
    const manifest = JSON.parse(manifestTool.definition.execute({ taskId: created.taskId }, { agent: supervisor }))
    assert.equal(manifest.files.length, 1)
    assert.equal(manifest.files[0].bytes, 9)
    assert.match(manifest.files[0].sha256, /^[0-9a-f]{64}$/)
    assert.match(manifest.files[0].mode, /^0[0-7]{3}$/)
    assert.ok(guard({ agent: worker, name: 'write', arguments: { path: path.join(workspace, '.dsh-collab', 'sessions', A, 'private', 'x.md') } }))
    const complete = harness.tools.find(entry => entry.definition.name === 'collab_task_complete')
    await complete.definition.execute({ subtaskId: taskId, summary: 'written' }, { agent: worker })
    await close.definition.execute({ taskId: created.taskId }, { agent: supervisor })
    assert.ok(guard({ agent: worker, name: 'write', arguments: { path: path.join(deliveryDir, 'result.md') } }))
    assert.equal(guard({ agent: worker, name: 'read', arguments: { path: path.join(deliveryDir, 'result.md') } }), undefined)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a preset selected on an existing blank session installs and then removes collaboration setup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-preset-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const blank = harness.makeAgent(PLAIN, 'standard')
    await harness.emit('agent/created', { agent: blank, source: 'startup' })
    const workdir = path.join(workspace, '.dsh-collab', 'sessions', PLAIN)
    assert.equal(fs.existsSync(workdir), false)
    await harness.emit('agent-preset/selected', PLAIN, 'collab')
    assert.deepEqual(fs.readdirSync(workdir).sort(), ['comm', 'private', 'session.json'])
    assert.equal(harness.tools.find(entry => entry.definition.name === 'collab_info').options.when({ agent: blank }), true)
    assert.ok(harness.prompts.get(PLAIN).length === 1)
    await harness.emit('agent-preset/selected', PLAIN, 'standard')
    assert.equal(harness.tools.find(entry => entry.definition.name === 'collab_info').options.when({ agent: blank }), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_send resumes a cold target and delivers a wake notification', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-send-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    harness.live.delete(B)
    const delivered = []
    harness.ctx.agents.resume = async ({ resumeSessionId }) => {
      const resumed = { id: resumeSessionId, followup: message => delivered.push(message) }
      harness.live.set(resumeSessionId, resumed)
      return { agent: resumed, dispose: async () => {} }
    }
    await harness.commands[0].handler({
      agent: a,
      rawInput: `authorize ${A} ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    const result = await tool.execute(
      { target: B, message: 'hello from A' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'hello from A' } },
    )
    assert.match(result, /resumed/)
    assert.equal(delivered.length, 1)
    assert.match(delivered[0].content[0].text, /collab_inbox/)
    const inbox = path.join(workspace, '.dsh-collab', 'sessions', A, 'comm', B, 'outbox')
    assert.equal(fs.readdirSync(inbox).filter(name => name.endsWith('.json')).length, 1)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_send wakes a cold target through the Session controller so its preset mounts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-send-preset-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    harness.live.delete(B)
    const delivered = []
    const controllerCalls = []
    const resumeCalls = []
    harness.ctx.provide('sessionController', {
      async resolveAgent(sessionId) {
        controllerCalls.push(sessionId)
        const resumed = { id: sessionId, followup: message => delivered.push(message) }
        harness.live.set(sessionId, resumed)
        return { agent: resumed }
      },
    })
    harness.ctx.agents.resume = async ({ resumeSessionId }) => {
      resumeCalls.push(resumeSessionId)
      throw new Error('bare resume must not run when the Session controller exists')
    }
    await harness.commands[0].handler({
      agent: a,
      rawInput: `authorize ${A} ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    const result = await tool.execute(
      { target: B, message: 'hello from A' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'hello from A' } },
    )
    assert.match(result, /resumed/)
    assert.deepEqual(controllerCalls, [B])
    assert.deepEqual(resumeCalls, [])
    assert.equal(delivered.length, 1)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a running target is steered into its next step instead of waiting for its next turn', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-steer-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    const steered = []
    let followedUp = false
    b.status = 'running'
    b.steer = message => steered.push(message)
    b.followup = () => { followedUp = true }
    await harness.commands[0].handler({
      agent: a,
      rawInput: `authorize ${A} ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    const result = await tool.execute(
      { target: B, message: 'quick reply' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'quick reply' } },
    )
    assert.match(result, /steered/)
    assert.equal(steered.length, 1)
    assert.equal(followedUp, false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_send refuses a pair that is not explicitly authorized', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-unauthorized-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    await assert.rejects(
      tool.execute(
        { target: B, message: 'should be blocked' },
        { agent: a, name: 'collab_send', arguments: { target: B, message: 'should be blocked' } },
      ),
      /未授权|协同授权/,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_inbox hides a queued message after the pair is revoked', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-revoke-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    const command = harness.commands[0].handler
    const invocation = { agent: a, attachments: [], signal: new AbortController().signal }
    await command({ ...invocation, rawInput: `authorize ${A} ${B}` })
    const send = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    await send.execute(
      { target: B, message: 'should be hidden after revoke' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'should be hidden after revoke' } },
    )
    await command({ ...invocation, rawInput: `revoke ${A} ${B}` })
    const inbox = harness.tools.find(entry => entry.definition.name === 'collab_inbox').definition
    const text = inbox.execute({}, { agent: b, name: 'collab_inbox', arguments: {} })
    assert.match(text, /blocked by authorization/)
    assert.doesNotMatch(text, /should be hidden after revoke/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a one-sided grant does not authorize communication until the other side grants too', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-bilateral-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    const command = harness.commands[0].handler
    const invocation = { agent: a, attachments: [], signal: new AbortController().signal }
    const oneSide = await command({ ...invocation, rawInput: `grant ${A} ${B}` })
    const oneSideState = JSON.parse(oneSide.text)
    assert.equal(oneSideState.pairs.length, 0)
    assert.equal(oneSideState.pending.length, 1)
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    await assert.rejects(
      tool.execute(
        { target: B, message: 'blocked one-sided' },
        { agent: a, name: 'collab_send', arguments: { target: B, message: 'blocked one-sided' } },
      ),
      /未授权|协同授权/,
    )
    await command({ ...invocation, rawInput: `grant ${B} ${A}` })
    const result = await tool.execute(
      { target: B, message: 'allowed bilateral' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'allowed bilateral' } },
    )
    assert.match(result, /delivered|queued/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the guard denies foreign workdir access through every supported tool shape', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-guard-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    const plain = harness.makeAgent(PLAIN, 'standard')
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    await harness.emit('agent/created', { agent: plain, source: 'startup' })
    const guard = harness.guards[0]
    const workdirB = path.join(workspace, '.dsh-collab', 'sessions', B)
    const workdirA = path.join(workspace, '.dsh-collab', 'sessions', A)
    const denied = call => guard({ agent: a, name: call.name, arguments: call.arguments })
    const allowed = call => guard({ agent: a, name: call.name, arguments: call.arguments })

    assert.equal(denied({ name: 'read', arguments: { file_path: path.join(workdirB, 'private', 'x') } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'read', arguments: { file_path: path.join(workdirB, 'comm', A, 'credential.json') } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'bash', arguments: { command: `cat ${workdirB}/private/x` } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'bash', arguments: { command: 'cat private/x', workdir: path.join(workdirB) } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'bash', arguments: { command: 'cat ../*/private/*' } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'working_directory', arguments: { cd: path.join(workdirB, 'private') } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'glob', arguments: { pattern: `${workdirB}/private/**` } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(allowed({ name: 'read', arguments: { file_path: path.join(workdirA, 'private', 'x') } }), undefined)
    assert.equal(allowed({ name: 'read', arguments: { file_path: path.join(workdirA, 'comm', B, 'credential.json') } }), undefined)
    a.session.currentCwd = workspace
    assert.equal(denied({ name: 'grep', arguments: { pattern: 'secret' } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'bash', arguments: { command: 'ls' } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    a.session.currentCwd = workdirA
    assert.equal(denied({ name: 'grep', arguments: { pattern: 'secret', path: workspace } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(allowed({ name: 'grep', arguments: { pattern: 'secret', path: workdirA } }), undefined)
    assert.equal(denied({ name: 'apply_patch', arguments: { input: `*** Begin Patch\n*** Update File: ${path.join(workdirB, 'private', 'x')}\n` } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    assert.equal(denied({ name: 'office_render', arguments: { input: path.join(workdirB, 'private', 'x.docx') } }).info.code, 'COLLAB_WORKDIR_SCOPE')
    // A normal project session keeps its shell/search behavior but still cannot
    // read a collaboration work directory by path.
    assert.equal(guard({ agent: plain, name: 'bash', arguments: { command: 'ls' } }), undefined)
    assert.equal(guard({ agent: plain, name: 'grep', arguments: { pattern: 'x' } }), undefined)
    assert.equal(guard({ agent: plain, name: 'read', arguments: { file_path: path.join(workdirB, 'private', 'x') } }).info.code, 'COLLAB_WORKDIR_SCOPE')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})


test('ordinary sessions are excluded from supervisor worker candidates and offers', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-ordinary-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const registryPath = path.join(root, 'registry.json')
    fs.writeFileSync(registryPath, JSON.stringify({
      version: 1,
      sessions: {
        [PLAIN]: { sessionId: PLAIN, preset: 'standard', workdir: workspace, title: 'ordinary' },
      },
    }))
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    const ordinary = harness.makeAgent(PLAIN, 'standard')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    await harness.emit('agent/created', { agent: ordinary, source: 'startup' })
    const admin = harness.ctx.get('collabAdmin')
    const board = admin.board(A)
    assert.deepEqual(board.workers.map(item => item.sessionId), [B])
    assert.throws(
      () => admin.panel(A, 'link', { worker: PLAIN, payload: { offer: true } }),
      /collaboration session/u,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('task open is explicit and task close rejects active subtasks', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-task-open-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    const open = harness.tools.find(entry => entry.definition.name === 'collab_task_open')
    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const close = harness.tools.find(entry => entry.definition.name === 'collab_task_close')
    const cancel = harness.tools.find(entry => entry.definition.name === 'collab_task_cancel')
    const opened = JSON.parse(open.definition.execute({ title: 'Bounded task' }, { agent: supervisor }))
    const taskId = opened.task.taskId
    const parentList = JSON.parse(harness.tools.find(entry => entry.definition.name === 'collab_task_list')
      .definition.execute({}, { agent: supervisor }))
    assert.equal(parentList[0].taskId, taskId)
    assert.throws(() => create.definition.execute({
      title: 'Implicit parent',
      instruction: 'Must be rejected',
    }, { agent: supervisor }), /taskId is required/u)
    const created = JSON.parse(create.definition.execute({
      taskId,
      title: 'Pending subtask',
      instruction: 'Wait for cancellation',
    }, { agent: supervisor }))
    assert.throws(() => close.definition.execute({ taskId }, { agent: supervisor }), /active subtask/u)
    const subtaskList = harness.tools.find(entry => entry.definition.name === 'collab_subtasks')
      .definition.execute({}, { agent: supervisor })
    assert.match(subtaskList, /Pending subtask/u)
    cancel.definition.execute({ taskId: created.subtask.id }, { agent: supervisor })
    assert.match(close.definition.execute({ taskId }, { agent: supervisor }), /closed/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('authorization surfaces reject ordinary sessions', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-auth-filter-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const registryPath = path.join(root, 'registry.json')
    fs.writeFileSync(registryPath, JSON.stringify({
      version: 1,
      sessions: {
        [PLAIN]: { sessionId: PLAIN, preset: 'standard', workdir: workspace, title: 'ordinary' },
      },
    }))
    const authorizationPath = path.join(root, 'authorization.json')
    fs.writeFileSync(authorizationPath, JSON.stringify({
      version: 2,
      grants: [
        { from: PLAIN, to: A }, { from: A, to: PLAIN },
        { from: A, to: B }, { from: B, to: A },
      ],
    }))
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath, authorizationPath })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    const admin = harness.ctx.get('collabAdmin')
    admin.authorize(A, B)
    assert.equal(admin.audit().some(entry => entry.event === 'authorization.authorize'), true)
    const listed = admin.listAuth()
    assert.deepEqual(listed.pairs.map(pair => [pair.a, pair.b]), [[A, B]])
    assert.deepEqual(listed.pending, [])
    const persisted = JSON.parse(fs.readFileSync(authorizationPath, 'utf8'))
    assert.equal(persisted.grants.some(grant => grant.from === PLAIN || grant.to === PLAIN), false)
    const authCommand = harness.commands.find(entry => entry.name === 'collab-auth')
    const refused = authCommand.handler({
      agent: supervisor,
      rawInput: `authorize ${PLAIN} ${A}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(refused.kind, 'error')
    assert.match(refused.text, /known collaboration sessions/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('cancelling an accepted request cancels its subtasks and closes the task', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-request-cancel-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, 'collab')
    const requester = harness.makeAgent(E, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    await harness.emit('agent/created', { agent: requester, source: 'startup' })
    const admin = harness.ctx.get('collabAdmin')
    admin.authorize(A, E)
    admin.panel(A, 'link', { worker: B, payload: { offer: true } })
    const submit = harness.tools.find(entry => entry.definition.name === 'collab_request_submit')
    const open = harness.tools.find(entry => entry.definition.name === 'collab_task_open')
    const create = harness.tools.find(entry => entry.definition.name === 'collab_subtask_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_subtask_assign')
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_request_accept')
    const cancel = harness.tools.find(entry => entry.definition.name === 'collab_request_cancel')
    const submitted = JSON.parse(await submit.definition.execute({
      title: 'Cancelable work',
      requirement: 'Do work that may be cancelled',
    }, { agent: requester }))
    const opened = JSON.parse(open.definition.execute({ title: 'Cancelable task' }, { agent: supervisor }))
    const created = JSON.parse(create.definition.execute({
      taskId: opened.task.taskId,
      title: 'Cancelable subtask',
      instruction: 'Wait for cancellation',
    }, { agent: supervisor }))
    await assign.definition.execute({
      taskId: opened.task.taskId,
      subtaskId: created.subtask.id,
      worker: B,
    }, { agent: supervisor })
    await accept.definition.execute({
      requestId: submitted.request.id,
      taskId: opened.task.taskId,
    }, { agent: supervisor })
    await cancel.definition.execute({
      requestId: submitted.request.id,
    }, { agent: requester })
    const tasks = JSON.parse(harness.tools.find(entry => entry.definition.name === 'collab_task_list')
      .definition.execute({}, { agent: supervisor }))
    assert.equal(tasks[0].status, 'closed')
    const subtasks = harness.tools.find(entry => entry.definition.name === 'collab_subtasks')
      .definition.execute({}, { agent: supervisor })
    assert.match(subtasks, /\[cancelled\]/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('archiving a collaboration session removes its grants and relationships', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-archive-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    const auth = harness.commands.find(command => command.name === 'collab-auth').handler
    const link = harness.commands.find(command => command.name === 'collab-link').handler
    const invocation = { agent: supervisor, attachments: [], signal: new AbortController().signal }
    await auth({ ...invocation, rawInput: `authorize ${A} ${B}` })
    await link({ ...invocation, rawInput: `link ${B} e30=` })
    const doctor = () => JSON.parse(harness.tools.find(entry => entry.definition.name === 'collab_doctor')
      .definition.execute({}, { agent: supervisor }))
    assert.equal(doctor().relationships, 1)
    assert.equal(doctor().grants, 2)
    await harness.emit('workspace/session-archived', { sessionId: B })
    assert.equal(doctor().relationships, 0)
    assert.equal(doctor().invalidGrants, 0)
    assert.equal(doctor().grants, 0)
    const registryFile = path.join(root, 'registry.json')
    assert.equal(JSON.parse(fs.readFileSync(registryFile, 'utf8')).sessions[B].archived, true)
    await harness.emit('workspace/session-unarchiving', { sessionId: B })
    assert.equal(JSON.parse(fs.readFileSync(registryFile, 'utf8')).sessions[B].archived, false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the authorization snapshot exposes the complete collaboration directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-directory-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const one = harness.makeAgent(B, PRESET)
    const two = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, one, two]) await harness.emit('agent/created', { agent, source: 'startup' })
    const admin = harness.ctx.get('collabAdmin')
    const snapshot = admin.listAuth()
    assert.deepEqual(snapshot.sessions.map(entry => entry.sessionId).sort(), [A, B, D].sort())
    assert.equal(snapshot.sessions.every(entry => entry.archived === false), true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('changing a session away from a collaboration preset removes its registry entry', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-preset-change-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    assert.ok(JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8')).sessions[A])
    await harness.emit('agent-preset/selected', A, 'standard')
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8')).sessions[A], undefined)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('an auditor audits completed work read-only and the worker reads the audit report', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-audit-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    const auditor = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, worker, auditor]) await harness.emit('agent/created', { agent, source: 'startup' })

    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const encode = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64')
    await link.handler({
      agent: supervisor,
      rawInput: `link ${B} ${encode({ capability: { name: 'worker' }, offer: true })}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const linkedAuditor = await link.handler({
      agent: supervisor,
      rawInput: `link ${D} ${encode({ capability: { name: 'auditor' }, offer: true, role: 'auditor' })}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    assert.equal(linkedAuditor.kind, 'success', linkedAuditor.text)

    const create = harness.tools.find(entry => entry.definition.name === 'collab_task_create')
    const assign = harness.tools.find(entry => entry.definition.name === 'collab_task_assign')
    const accept = harness.tools.find(entry => entry.definition.name === 'collab_task_accept')
    const complete = harness.tools.find(entry => entry.definition.name === 'collab_task_complete')
    const parentTaskId = openParentTask(harness, supervisor)

    const built = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Build', instruction: 'Build it', acceptance: 'Done' },
      { agent: supervisor },
    ))
    const executeId = built.subtask.id
    await assign.definition.execute({ taskId: executeId, worker: B }, { agent: supervisor })
    accept.definition.execute({ taskId: executeId }, { agent: worker })
    await complete.definition.execute({ taskId: executeId, summary: 'built' }, { agent: worker })

    // An executor cannot take an audit subtask.
    const badAudit = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Bad audit', instruction: 'x', acceptance: 'x', kind: 'audit', auditOf: [executeId] },
      { agent: supervisor },
    ))
    await assert.rejects(
      assign.definition.execute({ taskId: badAudit.subtask.id, worker: B }, { agent: supervisor }),
      /auditor/u,
    )

    const audited = JSON.parse(create.definition.execute(
      { taskId: parentTaskId, title: 'Audit', instruction: 'Audit it', acceptance: 'Verdict', kind: 'audit', auditOf: [executeId] },
      { agent: supervisor },
    ))
    const auditId = audited.subtask.id
    await assign.definition.execute({ taskId: auditId, worker: D }, { agent: supervisor })
    accept.definition.execute({ taskId: auditId }, { agent: auditor })

    const guard = harness.guards[0]
    const artifacts = path.join(root, 'shared', parentTaskId, 'artifacts')
    const auditDir = path.join(root, 'shared', parentTaskId, 'audit', D)
    // The auditor must not write artifacts.
    assert.ok(guard({ agent: auditor, name: 'write', arguments: { path: path.join(artifacts, 'x.txt') } }))
    // The auditor writes only its own audit report.
    assert.equal(guard({ agent: auditor, name: 'write', arguments: { path: path.join(auditDir, 'report.md') } }), undefined)
    // The worker reads the audit report but cannot write it.
    assert.equal(guard({ agent: worker, name: 'read', arguments: { path: path.join(auditDir, 'report.md') } }), undefined)
    assert.ok(guard({ agent: worker, name: 'write', arguments: { path: path.join(auditDir, 'x.md') } }))

    await complete.definition.execute({ taskId: auditId, summary: 'pass' }, { agent: auditor })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('the shared-data panel lists, creates, reads and configures datasets', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-panel-data-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    const auditor = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, worker, auditor]) await harness.emit('agent/created', { agent, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const encode = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64')
    await link.handler({ agent: supervisor, rawInput: `link ${B} ${encode({ offer: true })}`, attachments: [], signal: new AbortController().signal })
    await link.handler({ agent: supervisor, rawInput: `link ${D} ${encode({ offer: true, role: 'auditor' })}`, attachments: [], signal: new AbortController().signal })
    const admin = harness.ctx.get('collabAdmin')
    assert.equal(typeof admin.panel, 'function')

    // Creating datasets requires a configured prefix.
    assert.throws(() => admin.panel(A, 'dataCreate', { name: 'panel-data' }), /dataset name prefix/u)
    const prefixed = admin.panel(A, 'dataSetPrefix', { prefix: 'e2e' })
    assert.equal(prefixed.config.datasetPrefix, 'e2e-')
    const created = admin.panel(A, 'dataCreate', { name: 'panel-data', displayName: 'Panel data' })
    assert.equal(created.dataset.datasetName, 'e2e-panel-data')
    const listed = admin.panel(A, 'dataList', {})
    assert.deepEqual(listed.datasets.map(item => item.datasetName), ['e2e-panel-data'])
    assert.deepEqual(listed.workers, [B])
    assert.deepEqual(listed.auditors, [D])

    const tree = admin.panel(A, 'dataTree', { datasetName: 'e2e-panel-data' })
    assert.deepEqual(tree.entries.map(item => item.path), ['data.json', 'dataset-spec.md', 'versions'])
    const metadata = admin.panel(A, 'dataFile', { datasetName: 'e2e-panel-data', path: 'data.json' })
    assert.match(metadata.content, /"datasetName": "e2e-panel-data"/u)
    assert.equal(metadata.content.includes('\n  "'), true)
    const spec = admin.panel(A, 'dataFile', { datasetName: 'e2e-panel-data', path: 'dataset-spec.md' })
    assert.match(spec.content, /# Dataset Spec: e2e-panel-data/u)
    assert.throws(() => admin.panel(A, 'dataFile', { datasetName: 'e2e-panel-data', path: 'versions/v1' }), /only data\.json/u)

    const writer = admin.panel(A, 'dataSetWriter', { sessionId: B })
    assert.equal(writer.config.writerSessionId, B)
    const auditorConfig = admin.panel(A, 'dataSetAuditor', { sessionId: D })
    assert.equal(auditorConfig.config.auditorSessionId, D)
    assert.throws(() => admin.panel(A, 'dataSetWriter', { sessionId: D }), /not a worker/u)

    assert.throws(() => admin.panel(B, 'dataList', {}), /supervisor/u)
    assert.throws(() => admin.panel(A, 'dataTree', { datasetName: 'unknown' }), /not owned/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a supervisor lists and resolves its own pending conflicts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-conflict-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const otherSupervisor = harness.makeAgent(E, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    for (const agent of [supervisor, otherSupervisor, worker]) await harness.emit('agent/created', { agent, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const encode = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64')
    await link.handler({ agent: supervisor, rawInput: `link ${B} ${encode({ offer: true })}`, attachments: [], signal: new AbortController().signal })

    const raise = harness.tools.find(entry => entry.definition.name === 'collab_conflict_raise')
    const list = harness.tools.find(entry => entry.definition.name === 'collab_conflict_list')
    const resolve = harness.tools.find(entry => entry.definition.name === 'collab_conflict_resolve')
    const raised = JSON.parse(raise.definition.execute({ message: 'needs approval', requestedAction: 'write a file' }, { agent: worker }))
    assert.equal(raised.conflict.status, 'pending')

    const own = JSON.parse(list.definition.execute({}, { agent: supervisor }))
    assert.equal(own.conflicts.some(item => item.id === raised.conflict.id), true)
    const other = JSON.parse(list.definition.execute({}, { agent: otherSupervisor }))
    assert.equal(other.conflicts.some(item => item.id === raised.conflict.id), false)
    assert.throws(() => resolve.definition.execute({ conflictId: raised.conflict.id, decision: 'approve' }, { agent: otherSupervisor }), /unknown conflict/u)

    const resolved = JSON.parse(resolve.definition.execute({ conflictId: raised.conflict.id, decision: 'approve' }, { agent: supervisor }))
    assert.equal(resolved.conflict.status, 'approved')
    const after = JSON.parse(list.definition.execute({}, { agent: supervisor }))
    assert.equal(after.conflicts.some(item => item.id === raised.conflict.id), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_peers reports the auditor role', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-peers-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    const auditor = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, worker, auditor]) await harness.emit('agent/created', { agent, source: 'startup' })
    const link = harness.commands.find(entry => entry.name === 'collab-link')
    const encode = value => Buffer.from(JSON.stringify(value), 'utf8').toString('base64')
    await link.handler({ agent: supervisor, rawInput: `link ${B} ${encode({ offer: true })}`, attachments: [], signal: new AbortController().signal })
    await link.handler({ agent: supervisor, rawInput: `link ${D} ${encode({ offer: true, role: 'auditor' })}`, attachments: [], signal: new AbortController().signal })

    const peers = harness.tools.find(entry => entry.definition.name === 'collab_peers')
    const text = peers.definition.execute({}, { agent: supervisor })
    assert.match(text, new RegExp(`${B}.*role=worker`, 'u'))
    assert.match(text, new RegExp(`${D}.*role=auditor`, 'u'))
    assert.doesNotMatch(text, /role=ordinary/u)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('shared data rounds publish as a major and archived rounds stay readable', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-data-host-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorId = 'session-11111111-1111-4111-8111-111111111111'
    const workerId = 'session-22222222-2222-4222-8222-222222222222'
    const auditorId = 'session-33333333-3333-4333-8333-333333333333'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorId, worker: workerId, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: supervisorId, worker: auditorId, offer: true, role: 'auditor' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      relationshipsPath,
      sharedDataPaths: ['.spec', '.script', '.quarantine', 'data/.spec', 'data/.script', 'data/.quarantine'],
    })
    const supervisor = harness.makeAgent(supervisorId, 'supervisor')
    const worker = harness.makeAgent(workerId, 'collab')
    const auditor = harness.makeAgent(auditorId, 'collab')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    await harness.emit('agent/created', { agent: worker, source: 'startup' })
    await harness.emit('agent/created', { agent: auditor, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_create', supervisor, { name: 'panel' })
    call('collab_data_set_writer', supervisor, { sessionId: workerId })
    call('collab_data_set_auditor', supervisor, { sessionId: auditorId })
    const begin = call('collab_data_begin_write', worker, { datasetName: 'test-panel' })
    assert.equal(begin.version, 'v1.1')
    const writerDraftPath = call('collab_data_path', worker, { datasetName: 'test-panel' })
    assert.equal(writerDraftPath.write, true)
    assert.equal(writerDraftPath.path, begin.path)
    fs.writeFileSync(path.join(begin.path, 'dataset-catalog.json'), '{"rows":[]}')
    const auditDir = path.join(begin.path, 'audit', auditorId)
    fs.mkdirSync(auditDir, { recursive: true })
    fs.writeFileSync(path.join(auditDir, 'report.md'), '# audit\napproved\n')
    const reportHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(auditDir, 'report.md'))).digest('hex')
    call('collab_data_submit', worker, { datasetName: 'test-panel' })
    const writerPendingPath = call('collab_data_path', worker, { datasetName: 'test-panel' })
    assert.equal(writerPendingPath.write, false)
    call('collab_data_audit', auditor, {
      datasetName: 'test-panel',
      version: 'v1.1',
      decision: 'approve',
      summary: 'content accepted',
      evidence: [{ path: 'report.md', sha256: reportHash }],
    })
    const current = call('collab_data_path', worker, { datasetName: 'test-panel' })
    assert.ok(current.path.endsWith(path.join('versions', 'v1')))
    const archived = call('collab_data_path', worker, { datasetName: 'test-panel', version: 'v1.1' })
    assert.ok(archived.path.endsWith(path.join('archive', 'v1', 'v1.1')))
    const history = call('collab_data_history', supervisor, { datasetName: 'test-panel' })
    assert.equal(history.currentVersion, 'v1')
    assert.equal(history.activeRound, null)
    assert.equal(history.rounds.length, 1)
    assert.equal(history.rounds[0].id, 'v1.1')
    assert.equal(history.rounds[0].archived, true)
    assert.equal(history.rounds[0].audit.summary, 'content accepted')
    assert.deepEqual(history.rounds[0].audit.evidence, [{ path: 'report.md', sha256: reportHash }])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('global shared assets are read-only for data writers and auditors', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-assets-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorId = 'session-11111111-1111-4111-8111-111111111111'
    const workerId = 'session-22222222-2222-4222-8222-222222222222'
    const auditorId = 'session-33333333-3333-4333-8333-333333333333'
    const outsiderId = 'session-44444444-4444-4444-8444-444444444444'
    const readerId = 'session-55555555-5555-4555-8555-555555555555'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorId, worker: workerId, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: supervisorId, worker: auditorId, offer: true, role: 'auditor' })
    relationships.upsert({ supervisor: supervisorId, worker: readerId, offer: true, role: 'worker' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      relationshipsPath,
      sharedDataPaths: ['.spec', '.script', '.quarantine', 'data/.spec', 'data/.script', 'data/.quarantine'],
    })
    const supervisor = harness.makeAgent(supervisorId, 'supervisor')
    const worker = harness.makeAgent(workerId, 'collab')
    const auditor = harness.makeAgent(auditorId, 'collab')
    const outsider = harness.makeAgent(outsiderId, 'collab')
    const reader = harness.makeAgent(readerId, 'collab')
    for (const agent of [supervisor, worker, auditor, outsider, reader]) {
      await harness.emit('agent/created', { agent, source: 'startup' })
    }
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_set_writer', supervisor, { sessionId: workerId })
    call('collab_data_set_auditor', supervisor, { sessionId: auditorId })
    const sharedRoot = path.join(root, 'shared')
    for (const name of ['.spec', '.script', '.quarantine']) {
      fs.mkdirSync(path.join(sharedRoot, name), { recursive: true })
      fs.mkdirSync(path.join(sharedRoot, 'data', name), { recursive: true })
    }
    const spec = path.join(sharedRoot, '.spec', 'spec.json')
    const script = path.join(sharedRoot, '.script', 'run.py')
    const quarantine = path.join(sharedRoot, '.quarantine', 'row.json')
    fs.writeFileSync(spec, '{}')
    fs.writeFileSync(script, 'print(1)')
    fs.writeFileSync(quarantine, '{}')
    const dataSpec = path.join(sharedRoot, 'data', '.spec', 'spec.json')
    fs.writeFileSync(dataSpec, '{}')
    const guard = harness.guards[0]
    assert.equal(guard({ agent: worker, name: 'read', arguments: { path: spec } }), undefined)
    assert.equal(guard({ agent: worker, name: 'read', arguments: { path: dataSpec } }), undefined)
    assert.equal(guard({ agent: worker, name: 'read', arguments: { path: script } }), undefined)
    assert.equal(guard({ agent: auditor, name: 'read', arguments: { path: quarantine } }), undefined)
    assert.equal(guard({ agent: supervisor, name: 'read', arguments: { path: spec } }), undefined)
    // ordinary managed workers may read specs and scripts too
    assert.equal(guard({ agent: reader, name: 'read', arguments: { path: spec } }), undefined)
    assert.equal(guard({ agent: reader, name: 'read', arguments: { path: script } }), undefined)
    assert.ok(guard({ agent: reader, name: 'write', arguments: { path: spec } }))
    assert.ok(guard({ agent: outsider, name: 'read', arguments: { path: spec } }))
    assert.ok(guard({ agent: worker, name: 'write', arguments: { path: path.join(sharedRoot, '.spec', 'x.json') } }))
    assert.ok(guard({ agent: auditor, name: 'write', arguments: { path: path.join(sharedRoot, '.quarantine', 'x.json') } }))
    assert.equal(guard({ agent: worker, name: 'bash', arguments: { command: `cat "${spec}"` } }), undefined)
    assert.ok(guard({ agent: worker, name: 'bash', arguments: { command: `echo x > "${spec}"` } }))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('multiple auditors publish only after the all policy is satisfied', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-multi-audit-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorId = 'session-11111111-1111-4111-8111-111111111111'
    const writerId = 'session-22222222-2222-4222-8222-222222222222'
    const auditorAId = 'session-33333333-3333-4333-8333-333333333333'
    const auditorBId = 'session-44444444-4444-4444-8444-444444444444'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorId, worker: writerId, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: supervisorId, worker: auditorAId, offer: true, role: 'auditor' })
    relationships.upsert({ supervisor: supervisorId, worker: auditorBId, offer: true, role: 'auditor' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), relationshipsPath })
    const supervisor = harness.makeAgent(supervisorId, 'supervisor')
    const writer = harness.makeAgent(writerId, 'collab')
    const auditorA = harness.makeAgent(auditorAId, 'collab')
    const auditorB = harness.makeAgent(auditorBId, 'collab')
    for (const agent of [supervisor, writer, auditorA, auditorB]) {
      await harness.emit('agent/created', { agent, source: 'startup' })
    }
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_create', supervisor, { name: 'multi' })
    call('collab_data_set_writer', supervisor, { sessionId: writerId })
    call('collab_data_set_auditor', supervisor, { sessionId: auditorAId })
    call('collab_data_set_auditor', supervisor, { sessionId: auditorBId })
    call('collab_data_set_audit_policy', supervisor, { policy: 'all' })
    const begin = call('collab_data_begin_write', writer, { datasetName: 'test-multi' })
    fs.writeFileSync(path.join(begin.path, 'dataset-catalog.json'), '{"rows":[]}')
    call('collab_data_submit', writer, { datasetName: 'test-multi' })
    call('collab_data_audit', auditorA, { datasetName: 'test-multi', version: 'v1.1', decision: 'approve' })
    let history = call('collab_data_history', supervisor, { datasetName: 'test-multi' })
    assert.equal(history.currentVersion, null)
    assert.equal(history.rounds[0].status, 'pending_audit')
    call('collab_data_audit', auditorB, { datasetName: 'test-multi', version: 'v1.1', decision: 'approve' })
    history = call('collab_data_history', supervisor, { datasetName: 'test-multi' })
    assert.equal(history.currentVersion, 'v1')
    assert.equal(history.rounds[0].audits.length, 2)
    const admin = harness.ctx.get('collabAdmin')
    const rounds = admin.panel(supervisorId, 'dataRounds', { datasetName: 'test-multi' })
    assert.equal(rounds.auditPolicy, 'all')
    assert.equal(rounds.currentVersion, 'v1')
    assert.equal(rounds.rounds[0].audits.length, 2)
    assert.equal(rounds.rounds[0].archived, true)
    const removed = call('collab_data_remove_auditor', supervisor, { sessionId: auditorBId })
    assert.deepEqual(removed.config.auditorSessionIds, [auditorAId])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('collab_send retries a failed wake before reporting queued', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-retry-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const a = harness.makeAgent(A, PRESET)
    const b = harness.makeAgent(B, PRESET)
    await harness.emit('agent/created', { agent: a, source: 'startup' })
    await harness.emit('agent/created', { agent: b, source: 'startup' })
    harness.live.delete(B)
    const delivered = []
    let calls = 0
    harness.ctx.agents.resume = async ({ resumeSessionId }) => {
      calls += 1
      if (calls < 3) throw new Error('not ready')
      const resumed = { id: resumeSessionId, followup: message => delivered.push(message) }
      harness.live.set(resumeSessionId, resumed)
      return { agent: resumed, dispose: async () => {} }
    }
    await harness.commands[0].handler({
      agent: a,
      rawInput: `authorize ${A} ${B}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const tool = harness.tools.find(entry => entry.definition.name === 'collab_send').definition
    const result = await tool.execute(
      { target: B, message: 'hello' },
      { agent: a, name: 'collab_send', arguments: { target: B, message: 'hello' } },
    )
    assert.match(result, /resumed/)
    assert.equal(calls, 3)
    assert.equal(delivered.length, 1)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('archived draft roots leave the per-session writable table', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-roots-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorId = 'session-11111111-1111-4111-8111-111111111111'
    const writerId = 'session-22222222-2222-4222-8222-222222222222'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorId, worker: writerId, offer: true, role: 'worker' })
    const harness = fakeHarness(workspace)
    const policy = { resolve: () => ({ mode: 'workspace-write', additionalWritableRoots: [] }) }
    harness.ctx.provide('sandboxPolicy', policy)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      relationshipsPath,
      perSessionSandbox: true,
    })
    const supervisor = harness.makeAgent(supervisorId, 'supervisor')
    const writer = harness.makeAgent(writerId, 'collab')
    for (const agent of [supervisor, writer]) await harness.emit('agent/created', { agent, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_create', supervisor, { name: 'dead' })
    call('collab_data_set_writer', supervisor, { sessionId: writerId })
    const first = call('collab_data_begin_write', writer, { datasetName: 'test-dead' })
    fs.writeFileSync(path.join(first.path, 'dataset-catalog.json'), '{"v":1}')
    assert.ok(policy.resolve({ session: { id: writerId } }).additionalWritableRoots.includes(first.path))
    call('collab_data_submit', writer, { datasetName: 'test-dead' })
    assert.ok(!policy.resolve({ session: { id: writerId } }).additionalWritableRoots.includes(first.path))
    const second = call('collab_data_begin_write', writer, { datasetName: 'test-dead' })
    const roots = policy.resolve({ session: { id: writerId } }).additionalWritableRoots
    assert.ok(roots.includes(second.path))
    assert.ok(!roots.includes(first.path))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an archived draft path is no longer allowed through bash', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-read-roots-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorId = 'session-11111111-1111-4111-8111-111111111111'
    const writerId = 'session-22222222-2222-4222-8222-222222222222'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorId, worker: writerId, offer: true, role: 'worker' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), relationshipsPath })
    const supervisor = harness.makeAgent(supervisorId, 'supervisor')
    const writer = harness.makeAgent(writerId, 'collab')
    for (const agent of [supervisor, writer]) await harness.emit('agent/created', { agent, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_create', supervisor, { name: 'read' })
    call('collab_data_set_writer', supervisor, { sessionId: writerId })
    const draft = call('collab_data_begin_write', writer, { datasetName: 'test-read' })
    fs.writeFileSync(path.join(draft.path, 'dataset-catalog.json'), '{"v":1}')
    const guard = harness.guards[0]
    const command = `cat ${path.join(draft.path, 'dataset-catalog.json')}`
    assert.equal(guard({ agent: writer, name: 'bash', arguments: { command } }), undefined)
    call('collab_data_submit', writer, { datasetName: 'test-read' })
    const denied = guard({ agent: writer, name: 'bash', arguments: { command } })
    assert.equal(denied?.info?.code, 'COLLAB_SHARED_DELIVERY_SCOPE')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('shared readers are scoped to the current version', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-shared-scope-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorA = 'session-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const supervisorB = 'session-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const workerA = 'session-11111111-1111-4111-8111-111111111111'
    const workerB = 'session-22222222-2222-4222-8222-222222222222'
    const workerA2 = 'session-33333333-3333-4333-8333-333333333333'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorA, worker: workerA, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: supervisorA, worker: workerA2, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: supervisorB, worker: workerB, offer: true, role: 'worker' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), relationshipsPath })
    const a = harness.makeAgent(supervisorA, 'supervisor')
    const b = harness.makeAgent(supervisorB, 'supervisor')
    const wa = harness.makeAgent(workerA, 'collab')
    const wa2 = harness.makeAgent(workerA2, 'collab')
    const wb = harness.makeAgent(workerB, 'collab')
    for (const agent of [a, b, wa, wa2, wb]) await harness.emit('agent/created', { agent, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', a, { prefix: 'test' })
    call('collab_data_create', a, { name: 'shared' })
    call('collab_data_set_writer', a, { sessionId: workerA })
    const first = call('collab_data_begin_write', wa, { datasetName: 'test-shared' })
    fs.writeFileSync(path.join(first.path, 'dataset-catalog.json'), '{"v":1}')
    call('collab_data_submit', wa, { datasetName: 'test-shared' })
    const second = call('collab_data_begin_write', wa, { datasetName: 'test-shared' })
    fs.writeFileSync(path.join(second.path, 'dataset-catalog.json'), '{"v":2}')
    call('collab_data_submit', wa, { datasetName: 'test-shared' })
    call('collab_data_share', a, { datasetName: 'test-shared', supervisorId: supervisorB })
    const listed = call('collab_data_list', wb, {})
    assert.ok(listed.datasets.some(dataset => dataset.datasetName === 'test-shared'))
    const history = call('collab_data_history', wb, { datasetName: 'test-shared' })
    assert.ok(history.rounds.length > 0)
    assert.ok(history.rounds.every(round => round.major === 'v2'))
    assert.equal(history.rounds.every(round => round.audits === undefined), true)
    assert.throws(() => call('collab_data_path', wb, { datasetName: 'test-shared', version: 'v1' }), /not readable/u)
    assert.throws(() => call('collab_data_compare', wb, { datasetName: 'test-shared', fromVersion: 'v1', toVersion: 'v2' }), /limited to the owner, writer, and auditors/u)
    assert.throws(() => call('collab_data_verify', wb, { datasetName: 'test-shared', version: 'v1.1' }), /limited to the owner, writer, and auditors/u)
    const manifest = call('collab_data_manifest', wb, { datasetName: 'test-shared' })
    assert.equal(manifest.version, 'v2')
    // The owner's own ordinary worker sees only the published state.
    const workerListed = call('collab_data_list', wa2, {})
    const workerDataset = workerListed.datasets.find(dataset => dataset.datasetName === 'test-shared')
    assert.equal(workerDataset.versions, undefined)
    assert.equal(workerDataset.quality, undefined)
    const writerListed = call('collab_data_list', wa, {})
    const writerDataset = writerListed.datasets.find(dataset => dataset.datasetName === 'test-shared')
    assert.ok(Array.isArray(writerDataset.versions))
    const workerHistory = call('collab_data_history', wa2, { datasetName: 'test-shared' })
    assert.ok(workerHistory.rounds.every(round => round.major === 'v2' && round.audits === undefined))
    assert.throws(() => call('collab_data_compare', wa2, { datasetName: 'test-shared', fromVersion: 'v1', toVersion: 'v2' }), /limited to the owner, writer, and auditors/u)
    assert.throws(() => call('collab_data_verify', wa2, { datasetName: 'test-shared', version: 'v1.1' }), /limited to the owner, writer, and auditors/u)
    assert.throws(() => call('collab_data_path', wa2, { datasetName: 'test-shared', version: 'v1' }), /not readable/u)
    assert.ok(call('collab_data_path', wa2, { datasetName: 'test-shared' }).path !== undefined)
    // The shared supervisor sees the dataset, current version only.
    const bListed = call('collab_data_list', b, {})
    assert.ok(bListed.datasets.some(dataset => dataset.datasetName === 'test-shared'))
    const bDataset = bListed.datasets.find(dataset => dataset.datasetName === 'test-shared')
    assert.equal(bDataset.versions, undefined)
    assert.throws(() => call('collab_data_path', b, { datasetName: 'test-shared', version: 'v1' }), /not readable/u)
    assert.ok(call('collab_data_path', b, { datasetName: 'test-shared' }).path !== undefined)
    assert.throws(() => call('collab_data_compare', b, { datasetName: 'test-shared', fromVersion: 'v1', toVersion: 'v2' }), /limited to the owner, writer, and auditors/u)
    assert.throws(() => call('collab_data_verify', b, { datasetName: 'test-shared', version: 'v1.1' }), /limited to the owner, writer, and auditors/u)
    assert.throws(() => call('collab_data_begin_write', b, { datasetName: 'test-shared' }), /not the designated data writer/u)
    const admin = harness.ctx.get('collabAdmin')
    const panel = admin.panel(supervisorB, 'dataList', {})
    assert.ok(panel.sharedDatasets.some(dataset => dataset.datasetName === 'test-shared'))
    assert.ok(panel.datasets.every(dataset => dataset.datasetName !== 'test-shared'))
    // Owner-only operations stay denied for the shared supervisor.
    const owned = /not owned by this supervisor/u
    assert.throws(() => call('collab_data_rename', b, { datasetName: 'test-shared', newName: 'b-owns' }), owned)
    assert.throws(() => call('collab_data_delete', b, { datasetName: 'test-shared' }), owned)
    assert.throws(() => call('collab_data_deprecate', b, { datasetName: 'test-shared' }), owned)
    assert.throws(() => call('collab_data_share', b, { datasetName: 'test-shared', supervisorId: supervisorB }), owned)
    assert.throws(() => call('collab_data_unshare', b, { datasetName: 'test-shared', supervisorId: supervisorB }), owned)
    assert.throws(() => call('collab_data_set_quality', b, { datasetName: 'test-shared', quality: { minRows: 0 } }), owned)
    assert.throws(() => call('collab_data_audit', b, { datasetName: 'test-shared', version: 'v2', decision: 'approve' }), /not the designated data auditor/u)
    assert.throws(() => admin.panel(supervisorB, 'dataRename', { datasetName: 'test-shared', newName: 'b-owns' }), owned)
    assert.throws(() => admin.panel(supervisorB, 'dataDelete', { datasetName: 'test-shared' }), owned)
    assert.throws(() => admin.panel(supervisorB, 'dataTree', { datasetName: 'test-shared' }), owned)
    assert.throws(() => admin.panel(supervisorB, 'dataRounds', { datasetName: 'test-shared' }), owned)
    const afterDenied = call('collab_data_list', b, {}).datasets.find(dataset => dataset.datasetName === 'test-shared')
    assert.equal(afterDenied.status, 'published')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('the data panel exposes sharing, quality gates, and the manifest', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-panel-ops-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const supervisorA = 'session-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const supervisorB = 'session-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const writerId = 'session-11111111-1111-4111-8111-111111111111'
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: supervisorA, worker: writerId, offer: true, role: 'worker' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), relationshipsPath })
    const a = harness.makeAgent(supervisorA, 'supervisor')
    const b = harness.makeAgent(supervisorB, 'supervisor')
    const writer = harness.makeAgent(writerId, 'collab')
    for (const agent of [a, b, writer]) await harness.emit('agent/created', { agent, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', a, { prefix: 'test' })
    call('collab_data_create', a, { name: 'panel' })
    call('collab_data_set_writer', a, { sessionId: writerId })
    const draft = call('collab_data_begin_write', writer, { datasetName: 'test-panel' })
    fs.writeFileSync(path.join(draft.path, 'dataset-catalog.json'), '{"v":1}')
    call('collab_data_submit', writer, { datasetName: 'test-panel' })
    const admin = harness.ctx.get('collabAdmin')
    const shared = admin.panel(supervisorA, 'dataShare', { datasetName: 'test-panel', supervisorId: supervisorB })
    assert.deepEqual(shared.dataset.sharedWith, [supervisorB])
    const unshared = admin.panel(supervisorA, 'dataUnshare', { datasetName: 'test-panel', supervisorId: supervisorB })
    assert.deepEqual(unshared.dataset.sharedWith, [])
    const quality = admin.panel(supervisorA, 'dataSetQuality', { datasetName: 'test-panel', quality: { requiredFields: ['metric'] } })
    assert.deepEqual(quality.dataset.quality, { requiredFields: ['metric'] })
    const manifest = admin.panel(supervisorA, 'dataManifest', { datasetName: 'test-panel' })
    assert.equal(manifest.manifest.version, 'v1')
    assert.ok(manifest.manifest.files.some(file => file.path === 'dataset-catalog.json'))
    const validation = admin.panel(supervisorA, 'dataValidate', { datasetName: 'test-panel' })
    assert.equal(validation.result.ok, false)
    assert.match(validation.result.errors.join(' '), /metric/u)
    const listed = admin.panel(supervisorA, 'dataList', {})
    assert.ok(listed.supervisors.includes(supervisorB))
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('an auditor can write only the pending round audit directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-audit-write-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: A, worker: B, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: A, worker: D, offer: true, role: 'auditor' })
    const harness = fakeHarness(workspace)
    const policy = { resolve: () => ({ mode: 'workspace-write', additionalWritableRoots: [] }) }
    harness.ctx.provide('sandboxPolicy', policy)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      relationshipsPath,
      perSessionSandbox: true,
    })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const writer = harness.makeAgent(B, PRESET)
    const auditor = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, writer, auditor]) await harness.emit('agent/created', { agent, source: 'startup' })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const call = (name, agent, args) => JSON.parse(tool(name).execute(args, { agent }))
    call('collab_data_set_prefix', supervisor, { prefix: 'test' })
    call('collab_data_create', supervisor, { name: 'audit-write' })
    call('collab_data_set_writer', supervisor, { sessionId: B })
    call('collab_data_set_auditor', supervisor, { sessionId: D })
    const draft = call('collab_data_begin_write', writer, { datasetName: 'test-audit-write' })
    fs.writeFileSync(path.join(draft.path, 'dataset-catalog.json'), '{"v":1}')
    call('collab_data_submit', writer, { datasetName: 'test-audit-write' })

    const auditorPath = call('collab_data_path', auditor, { datasetName: 'test-audit-write', version: 'v1.1' })
    assert.equal(auditorPath.auditWrite, true)
    assert.ok(typeof auditorPath.auditDir === 'string')
    const auditorRoots = policy.resolve({ session: { id: D } }).additionalWritableRoots
    assert.ok(auditorRoots.includes(auditorPath.auditDir))

    const writerPath = call('collab_data_path', writer, { datasetName: 'test-audit-write', version: 'v1.1' })
    assert.equal(writerPath.auditWrite, undefined)
    const writerRoots = policy.resolve({ session: { id: B } }).additionalWritableRoots
    assert.ok(!writerRoots.includes(auditorPath.auditDir))

    call('collab_data_audit', auditor, { datasetName: 'test-audit-write', version: 'v1.1', decision: 'approve' })
    const afterApprove = policy.resolve({ session: { id: D } }).additionalWritableRoots
    assert.ok(!afterApprove.includes(auditorPath.auditDir))

    const doctor = JSON.parse(tool('collab_doctor').execute({}, { agent: supervisor }))
    assert.ok(doctor.sandbox.missingRoots.some(item => item.root === auditorPath.auditDir))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('audit target errors describe the full auditOf rule', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-audit-rule-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const relationshipsPath = path.join(root, 'relationships.json')
    const relationships = new RelationshipStore(relationshipsPath)
    relationships.upsert({ supervisor: A, worker: B, offer: true, role: 'worker' })
    relationships.upsert({ supervisor: A, worker: D, offer: true, role: 'auditor' })
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json'), relationshipsPath })
    const supervisor = harness.makeAgent(A, 'supervisor')
    const worker = harness.makeAgent(B, PRESET)
    const auditor = harness.makeAgent(D, PRESET)
    for (const agent of [supervisor, worker, auditor]) await harness.emit('agent/created', { agent, source: 'startup' })
    await harness.commands[0].handler({
      agent: supervisor,
      rawInput: `authorize ${A} ${D}`,
      attachments: [],
      signal: new AbortController().signal,
    })
    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const parentTaskId = openParentTask(harness, supervisor, 'Audit rule')
    const created = JSON.parse(tool('collab_task_create').execute({
      taskId: parentTaskId,
      title: 'Execute step',
      instruction: 'do work',
      acceptance: 'done',
    }, { agent: supervisor }))
    const executeSubtaskId = created.subtask.id
    const audit = JSON.parse(tool('collab_task_create').execute({
      taskId: parentTaskId,
      title: 'Audit step',
      instruction: 'audit work',
      acceptance: 'audited',
      kind: 'audit',
      auditOf: [executeSubtaskId],
    }, { agent: supervisor }))
    await assert.rejects(
      Promise.resolve(tool('collab_task_assign').execute({ taskId: audit.subtask.id, worker: D }, { agent: supervisor })),
      /auditOf must reference a done execute subtask/u,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('collab_data_create explains how to set the prefix', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-prefix-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    const supervisor = harness.makeAgent(A, 'supervisor')
    await harness.emit('agent/created', { agent: supervisor, source: 'startup' })
    const create = harness.tools.find(entry => entry.definition.name === 'collab_data_create').definition
    assert.throws(
      () => create.execute({ name: 'no-prefix' }, { agent: supervisor }),
      /collab_data_set_prefix/u,
    )
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

function createStubRegistry() {
  const state = { requests: [], sessions: new Map() }
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8'))
    state.requests.push({ method: request.method, path: url.pathname, body, headers: request.headers })
    const send = (status, payload) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(payload))
    }
    if (request.method === 'POST' && url.pathname === '/v1/sessions') {
      const token = `token-${state.sessions.size + 1}`
      state.sessions.set(body.sessionId, { token, body })
      return send(201, { sessionId: body.sessionId, sessionToken: token, epoch: 1, retryAfter: 60 })
    }
    if (request.method === 'GET' && url.pathname === '/v1/sessions') {
      const skill = url.searchParams.get('skill')
      return send(200, {
        sessions: [...state.sessions.entries()]
          .filter(([, value]) => skill === null || value.body.card?.skills?.some(item => item.id === skill))
          .map(([sessionId, value]) => ({
            sessionId,
            namespace: value.body.namespace,
            card: value.body.card,
            activeTasks: value.body.activeTasks ?? 0,
          })),
      })
    }
    const heartbeat = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/heartbeat$/)
    if (request.method === 'POST' && heartbeat !== null) {
      const sessionId = decodeURIComponent(heartbeat[1])
      const session = state.sessions.get(sessionId)
      if (session === undefined || request.headers.authorization !== `Bearer ${session.token}`) {
        return send(401, { error: { code: 'INVALID_SESSION_TOKEN', message: 'bad token' } })
      }
      return send(202, { sessionId, retryAfter: 60 })
    }
    const sessionPath = url.pathname.match(/^\/v1\/sessions\/([^/]+)$/)
    if (request.method === 'DELETE' && sessionPath !== null) {
      state.sessions.delete(decodeURIComponent(sessionPath[1]))
      return send(200, { ok: true })
    }
    const taskResult = url.pathname.match(/^\/v1\/tasks\/([^/]+)\/result$/)
    if (request.method === 'POST' && taskResult !== null) {
      return send(200, { ok: true, taskId: decodeURIComponent(taskResult[1]) })
    }
    const taskMatch = url.pathname.match(/^\/v1\/sessions\/([^/]+)\/tasks$/)
    if (request.method === 'POST' && taskMatch !== null) {
      return send(202, { taskId: body.task?.taskId ?? 'task-1', queued: false })
    }
    send(404, { error: { code: 'NOT_FOUND', message: 'unknown route' } })
  })
  return { server, state }
}

test('remote registry mode registers a session and exposes the registry tools', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-remote-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  const stub = createStubRegistry()
  await new Promise(resolve => stub.server.listen(0, '127.0.0.1', resolve))
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      registryMode: 'remote',
      registryUrl: `http://127.0.0.1:${stub.server.address().port}`,
      registryOrgId: 'org-quant',
      registryNamespace: 'org-quant',
      registryProof: { type: 'token', value: 'dev-quant' },
      registryHeartbeatSeconds: 60,
      registryDataUrl: 'http://127.0.0.1:1',
    })
    const agent = harness.makeAgent(A, PRESET)
    await harness.emit('agent/created', { agent, source: 'startup' })

    const registration = stub.state.requests.find(request => request.method === 'POST' && request.path === '/v1/sessions')
    assert.ok(registration !== undefined)
    assert.equal(registration.body.sessionId, A)
    assert.equal(registration.body.namespace, 'org-quant')
    assert.equal(registration.body.card.extensions.preset, 'collab')
    assert.equal(registration.body.card.provider.organization, 'org-quant')

    const names = harness.tools.map(entry => entry.definition.name)
    for (const name of [
      'collab_registry_publish',
      'collab_registry_list',
      'collab_registry_heartbeat',
      'collab_registry_unregister',
      'collab_registry_task',
      'collab_registry_task_report',
      'collab_registry_task_result',
      'collab_registry_task_cancel',
      'collab_registry_task_retry',
      'collab_registry_schedule',
      'collab_data_remote_manifest',
      'collab_data_remote_pull',
    ]) {
      assert.ok(names.includes(name), `missing tool ${name}`)
    }

    const tool = name => harness.tools.find(entry => entry.definition.name === name).definition
    const listed = JSON.parse(await tool('collab_registry_list').execute({}, { agent }))
    assert.ok(listed.sessions.some(session => session.sessionId === A))

    const heartbeat = JSON.parse(await tool('collab_registry_heartbeat').execute({}, { agent }))
    assert.equal(heartbeat.retryAfter, 60)

    await tool('collab_registry_task').execute({ sessionId: A, task: { taskId: 'task-1', instruction: 'ok' } }, { agent })
    const dispatchedTask = stub.state.requests.find(request => request.path === `/v1/sessions/${A}/tasks` && request.method === 'POST')
    assert.equal(dispatchedTask.headers['x-collab-session-id'], A)
    await tool('collab_registry_task').execute({ sessionId: 'session-other', task: { taskId: 'task-other', instruction: 'ok' } }, { agent })
    const retried = JSON.parse(await tool('collab_registry_task_retry').execute({ taskId: 'task-other' }, { agent }))
    assert.match(retried.taskId, /^task-other-retry-/u)
    assert.equal(retried.sessionId, 'session-other')
    stub.state.sessions.set('worker-dataset', {
      token: 'worker-token',
      body: {
        namespace: 'org-quant',
        activeTasks: 2,
        card: { name: 'worker-dataset', skills: [{ id: 'dataset:demo' }], extensions: { capacity: 2 } },
      },
    })
    stub.state.sessions.set('worker-preferred', {
      token: 'preferred-token',
      body: {
        namespace: 'org-quant',
        activeTasks: 0,
        card: { name: 'worker-preferred', skills: [{ id: 'dataset:demo' }], extensions: { capacity: 1 } },
      },
    })
    const scheduled = JSON.parse(await tool('collab_registry_schedule').execute({ dataset: 'demo', task: { taskId: 'sched-1', instruction: 'ok' } }, { agent }))
    assert.equal(scheduled.sessionId, 'worker-preferred')
    const admin = harness.ctx.get('collabAdmin')
    const overview = await admin.panel(A, 'registry', {})
    assert.equal(overview.remote, true)
    assert.equal(typeof overview.metrics.attempts, 'number')
    assert.equal(typeof overview.sla.successRate, 'number')
    assert.equal(typeof overview.sla.windowMs, 'number')
    assert.equal(typeof overview.sla.p50, 'number')
    assert.equal(typeof overview.sla.p95, 'number')
    assert.ok(overview.sessions.some(session => session.sessionId === A))
    assert.ok(overview.tasks.some(task => task.taskId === 'task-1' && task.direction === 'outbound'))
    const filtered = await admin.panel(A, 'registry', { sessionId: A })
    assert.ok(filtered.tasks.every(task => task.sessionId === A))
    assert.equal(filtered.total, 1)

    const report = JSON.parse(await tool('collab_registry_task_report').execute({ taskId: 'task-x', ok: true, summary: 'done', artifacts: ['out/a.txt'] }, { agent }))
    assert.equal(report.ok, true)
    const reported = stub.state.requests.find(request => request.path === '/v1/tasks/task-x/result')
    assert.equal(reported.body.ok, true)
    assert.equal(reported.headers.authorization, 'Bearer token-1')
    assert.equal(reported.body.summary, 'done')
    assert.deepEqual(reported.body.artifacts, ['out/a.txt'])

    stub.state.sessions.delete('worker-dataset')
    stub.state.sessions.delete('worker-preferred')
    await tool('collab_registry_unregister').execute({}, { agent })
    assert.equal(stub.state.sessions.size, 0)
  } finally {
    stub.server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('local registry mode does not expose remote registry tools', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-remote-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, { advancedCommands: true, registryPath: path.join(root, 'registry.json') })
    assert.equal(harness.tools.some(entry => entry.definition.name.startsWith('collab_registry_')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

async function waitForRemote(check, timeout = 2_000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for remote registry state')
}

test('archiving unregisters and unarchiving a live session re-registers', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-remote-archive-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  const stub = createStubRegistry()
  await new Promise(resolve => stub.server.listen(0, '127.0.0.1', resolve))
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      registryMode: 'remote',
      registryUrl: `http://127.0.0.1:${stub.server.address().port}`,
      registryOrgId: 'org-quant',
      registryNamespace: 'org-quant',
      registryProof: { type: 'token', value: 'dev-quant' },
      registryHeartbeatSeconds: 60,
    })
    const agent = harness.makeAgent(A, PRESET)
    await harness.emit('agent/created', { agent, source: 'startup' })
    assert.equal(stub.state.sessions.has(A), true)

    await harness.emit('workspace/session-archived', { sessionId: A })
    await waitForRemote(() => stub.state.sessions.has(A) === false)

    await harness.emit('workspace/session-unarchiving', { sessionId: A })
    await waitForRemote(() => stub.state.sessions.has(A) === true)
    assert.equal(stub.state.sessions.has(A), true)
  } finally {
    stub.server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('unarchiving without a live agent does not register', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-collab-remote-unarchive-'))
  const workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace, { recursive: true })
  const stub = createStubRegistry()
  await new Promise(resolve => stub.server.listen(0, '127.0.0.1', resolve))
  try {
    const harness = fakeHarness(workspace)
    apply(harness.ctx, {
      advancedCommands: true,
      registryPath: path.join(root, 'registry.json'),
      registryMode: 'remote',
      registryUrl: `http://127.0.0.1:${stub.server.address().port}`,
      registryOrgId: 'org-quant',
      registryNamespace: 'org-quant',
      registryProof: { type: 'token', value: 'dev-quant' },
      registryHeartbeatSeconds: 60,
    })
    const agent = harness.makeAgent(A, PRESET)
    await harness.emit('agent/created', { agent, source: 'startup' })
    await harness.emit('workspace/session-archived', { sessionId: A })
    await waitForRemote(() => stub.state.sessions.has(A) === false)
    const posts = stub.state.requests.filter(request => request.method === 'POST' && request.path === '/v1/sessions').length

    harness.live.delete(A)
    await harness.emit('workspace/session-unarchiving', { sessionId: A })
    await new Promise(resolve => setTimeout(resolve, 100))
    const after = stub.state.requests.filter(request => request.method === 'POST' && request.path === '/v1/sessions').length
    assert.equal(after, posts)
  } finally {
    stub.server.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
