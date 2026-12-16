/** Role/prompt conflict detection and durable approval records. */
import crypto from 'node:crypto'
import path from 'node:path'
import { fileStamp, readStateJson, withFileLock, writeJson } from './layout.js'

const WRITE = /\b(?:write|edit|modify|delete|remove|copy|move|patch)\b[\s\S]{0,30}\b(?:file|artifact|report|data|code|script)\b|(?:写|修改|删除|复制|移动|编辑)(?:文件(?!名)|产物|报告|数据|代码|脚本)/iu
const EXEC = /\b(?:run|execute|rerun)\b[\s\S]{0,20}\b(?:code|script|backtest|command|shell|bash|powershell)\b|(?:运行|执行)(?:回测|代码|脚本|命令|shell|bash|生产)/iu
const NEGATION_BEFORE = /(?:\b(?:not|never|no|without|avoid|don't|doesn't|didn't|mustn't|shouldn't|cannot|can't)\b[^.;!?\n]{0,24}|(?:不|勿|禁止|避免|严禁|无需|不用|不得|不可|不能|不是|并非|拒绝|防止|只读|不准|不许)[^。；;.!?\n]{0,6})$/iu

function hasAffirmative(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  for (const match of text.matchAll(new RegExp(pattern.source, flags))) {
    const before = text.slice(Math.max(0, match.index - 32), match.index)
    if (!NEGATION_BEFORE.test(before)) return true
  }
  return false
}
const AUDIT = /(?:audit|review|审计|审核|复核)/iu

const finding = (code, severity, message, extra = {}) => ({ code, severity, message, ...extra })

export function checkPromptConflict({ role, preset, prompt }) {
  const text = typeof prompt === 'string' ? prompt : ''
  const findings = []
  const effectiveRole = role === 'auditor' || role === 'worker' || role === 'supervisor'
    ? role
    : (preset === 'supervisor' ? 'supervisor' : 'worker')
  if (!text.trim()) return { allowed: true, requiresApproval: false, findings }
  if (effectiveRole === 'supervisor' && (hasAffirmative(text, WRITE) || hasAffirmative(text, EXEC))) {
    findings.push(finding('SUPERVISOR_EXECUTION_FORBIDDEN', 'blocking', 'Supervisor prompt asks for execution or writes.'))
  }
  if (effectiveRole === 'auditor') {
    if (/(?:write|edit|modify|delete|remove|copy|move|patch)[\s\S]{0,80}(?:artifact|producer|source\s+data|产物|源数据)/iu.test(text)) findings.push(finding('AUDITOR_WRITE_FORBIDDEN', 'blocking', 'Auditor prompt asks to modify artifacts or source data.'))
    if (hasAffirmative(text, EXEC)) findings.push(finding('AUDITOR_EXECUTION_FORBIDDEN', 'blocking', 'Auditor prompt asks to execute production work.'))
  }
  if (effectiveRole === 'worker' && (
    /(?:audit|review)\s+(?:your|its|their|my)\s+own\s+(?:work|result|results|artifact|artifacts|output)/iu.test(text)
    || /(?:审计|审核)(?:自己的|自身的|你自己的|我自己的)(?:工作|结果|产物|成果)/iu.test(text)
  )) {
    findings.push(finding('WORKER_SELF_AUDIT', 'blocking', 'Worker prompt asks to audit its own work.'))
  }
  return {
    allowed: !findings.some(item => item.severity === 'blocking'),
    requiresApproval: findings.some(item => item.severity === 'approval'),
    findings,
  }
}

export class ConflictStore {
  constructor(file) { this.file = file; this.state = undefined }
  read() {
    const stamp = fileStamp(this.file)
    if (this.state !== undefined && this.stamp === stamp) return this.state
    const raw = readStateJson(this.file)
    const conflicts = Array.isArray(raw?.conflicts) ? raw.conflicts.filter(item => typeof item?.id === 'string') : []
    this.state = { version: 1, conflicts }
    this.stamp = stamp
    return this.state
  }
  write(state) {
    this.state = state
    writeJson(this.file, { version: 1, conflicts: state.conflicts })
    this.stamp = fileStamp(this.file)
  }
  list(status) {
    return this.read().conflicts.filter(item => status === undefined || item.status === status).map(item => ({ ...item }))
  }
  listForSupervisor(supervisor, status = 'pending') {
    return this.read().conflicts.filter(item => item.supervisor === supervisor && (status === undefined || item.status === status)).map(item => ({ ...item }))
  }
  raise({ sessionId, supervisor, role, preset, prompt, scope, code, message, taskId, subtaskId }) {
    const conflict = {
      id: `conflict-${crypto.randomUUID()}`,
      sessionId,
      supervisor,
      role,
      preset,
      scope,
      code,
      severity: 'approval',
      message,
      promptHash: crypto.createHash('sha256').update(String(prompt ?? '')).digest('hex').slice(0, 16),
      ...(taskId === undefined ? {} : { taskId }),
      ...(subtaskId === undefined ? {} : { subtaskId }),
      status: 'pending',
      createdAt: Date.now(),
    }
    return withFileLock(this.file, () => {
      this.state = undefined
      const state = this.read()
      state.conflicts.push(conflict)
      this.write(state)
      return conflict
    })
  }
  resolve(id, decision, supervisor, note) {
    return withFileLock(this.file, () => {
      this.state = undefined
      const state = this.read()
      const conflict = state.conflicts.find(item => item.id === id)
      if (conflict === undefined || conflict.supervisor !== supervisor) throw new Error(`unknown conflict: ${id}`)
      if (conflict.status !== 'pending') throw new Error(`conflict is already ${conflict.status}`)
      conflict.status = decision === 'approve' ? 'approved' : 'rejected'
      conflict.resolvedAt = Date.now()
      if (typeof note === 'string' && note.length > 0) conflict.note = note
      this.write(state)
      return conflict
    })
  }
}
