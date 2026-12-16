/**
 * Browser half of the collaboration-session plugin.
 *
 * The left sidebar's `sidebar.session.action` layer wraps the New-session row.
 * We keep the owner's New Session control and add one sibling entry that asks
 * the Workspace navigation service for a New Session under the `collab` Agent
 * preset in the currently selected Workspace. The Host half prepares the
 * per-session comm/private layout inside that Workspace.
 *
 * A small watcher activates a collab Session when its Agent starts running
 * because a peer message woke it, so the user sees the incoming request and
 * the result instead of having to find the session manually.
 */
window.__ModuleLoader__.load({
  id: '@xmodelin/dsh-collab-sessions',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-collab-sessions'
    /** Compatibility copy and selectors tied to DSH preset chrome. */
    const COMPAT = Object.freeze({
      presetText: /(协同会话|超级会话|Collab session|Supervisor session)/u,
      modeChip:
        'button[aria-haspopup="menu"][title*="Agent 预设"],'
        + 'button[aria-haspopup="menu"][title*="Agent preset"]',
      labels: Object.freeze({
        collab: '协同会话',
        supervisor: '超级会话',
        collabEn: 'Collab session',
        supervisorEn: 'Supervisor session',
      }),
    })

    const BOARD_TAB_ID = '@xmodelin/dsh-collab-sessions/supervisor-tasks'
    const BOARD_TAB_KIND = 'collabSupervisorTasks'
    const WORKERS_TAB_ID = '@xmodelin/dsh-collab-sessions/supervisor-workers'
    const WORKERS_TAB_KIND = 'collabSupervisorWorkers'
    const DATA_TAB_KIND = 'collabSupervisorData'
    const REGISTRY_TAB_ID = 'collab-registry'
    const REGISTRY_TAB_KIND = 'collabRegistry'
    const GLOBAL_PANEL_SESSION = 'session-00000000-0000-4000-8000-000000000000'
    let MenuItemButton
    let Button
    let IconCopyOutlineRegular
    let IconChecklistOutlineRegular
    let IconUserOutlineRegular
    try {
      const primitives = require('@deepseek-ai/dsh-client-ui-primitives/client')
      MenuItemButton = primitives.MenuItemButton
      Button = primitives.Button
      IconCopyOutlineRegular = primitives.IconCopyOutlineRegular
      IconChecklistOutlineRegular = primitives.IconChecklistOutlineRegular
      IconUserOutlineRegular = primitives.IconUserOutlineRegular
    } catch {
      MenuItemButton = undefined
      Button = undefined
      IconCopyOutlineRegular = undefined
      IconChecklistOutlineRegular = undefined
      IconUserOutlineRegular = undefined
    }

    const ZH = {
      'entry.short': '协同',
      'entry.label': '新建协同会话',
      'entry.hint': '新建协同会话或超级会话；超级会话只做协调调度',
      'entry.noWorkspace': '请先打开一个工作区。',
      'entry.notReady': '工作区仍在加载，请稍后重试。',
      'entry.createFailed': '无法新建协同会话，请稍后重试。',
      'entry.menuCollab': '协同会话',
      'entry.menuSupervisor': '超级会话',
      'panel.label': '协同授权',
      'registry.tab': '远程注册',
      'registry.title': '远程注册中心',
      'registry.sessions': '远程会话',
      'registry.tasks': '本机远程任务',
      'registry.tabSessions': '会话',
      'registry.tabTasks': '任务',
      'registry.tabConnection': '连接',
      'registry.connection': '连接信息',
      'registry.mode': '模式',
      'registry.registryUrl': 'Registry URL',
      'registry.namespace': 'Namespace',
      'registry.dataUrl': 'Data Gateway',
      'registry.adminOpen': '打开管理页',
      'registry.empty': '还没有远程会话。',
      'registry.off': '当前不是 remote 模式，或注册中心不可用。',
      'registry.refresh': '刷新',
      'registry.target': '目标',
      'registry.direction': '方向',
      'registry.status': '状态',
      'registry.filter': '筛选',
      'registry.all': '全部',
      'registry.allSessions': '全部会话',

      'registry.prev': '上一页',
      'registry.next': '下一页',
      'registry.metrics': '轮询：尝试 {attempts} · 命中 {results} · 404 {misses} · 错误 {errors}',
      'registry.sla': '完成 {completed} · 失败 {failed} · 取消 {cancelled} · 成功率 {rate}% · p50 {p50}ms · p95 {p95}ms',
      'registry.window': '统计窗口',
      'registry.window1h': '1 小时',
      'registry.window24h': '24 小时',
      'registry.window7d': '7 天',





      'panel.title': '协同授权',
      'panel.description': '只有协同会话支持相互通信；授权是双向的，必须双方都授权后才能通信。在“已授权会话对”查看现有关系，在“协同会话”勾选两个会话完成授权。',
      'panel.pairs': '已授权的会话对（双方）',
      'panel.pairsTab': '已授权会话对',
      'panel.sessionsTab': '协同会话',
      'panel.sessions': '协同会话',
      'panel.emptyPairs': '还没有双方都授权的会话对。',
      'data.title': '共享数据',
      'data.desc': '管理 supervisor 拥有的共享数据集。',
      'data.supervisorOnly': '只有 supervisor 会话可以管理共享数据。',
      'data.datasets': '我的数据集',
      'data.tabFiles': '文件',
      'data.tabRounds': '轮次',
      'data.tabAccess': '共享与质量',
      'data.tabSettings': '设置',
      'data.manifestShow': '生成清单',
      'data.qualityGate': '质量门禁',
      'data.filePreview': '文件预览',
      'data.actions': '操作',
      'data.namePlaceholder': 'dataset-name',
      'data.create': '创建数据集',
      'data.created': '数据集已创建',
      'data.empty': '还没有数据集。',
      'data.deprecate': '废弃',
      'data.confirmYes': '确认废弃',
      'data.cancel': '取消',
      'data.freshness': '新鲜度',
      'data.version': '版本',
      'data.round': '轮次',
      'data.freshUnknown': '新鲜度未标注',
      'data.emptyTree': '目录为空',
      'data.ownerConfig': '数据角色配置',
      'data.prefix': '数据集前缀',
      'data.prefixPlaceholder': 'e.g. us-equity',
      'data.savePrefix': '保存前缀',
      'data.prefixSaved': '前缀已保存',
      'data.writer': '数据写入',
      'data.auditor': '数据审计',
      'data.auditPolicy': '审计策略',
      'data.policyAll': '全部通过',
      'data.policyAny': '任一通过',
      'data.policyMajority': '多数通过',
      'data.noRounds': '还没有审计轮次',
      'data.archived': '已归档',
      'data.sharedWithMe': '共享给我',
      'data.owner': '所有者',
      'data.sharedWith': '共享给',
      'data.share': '添加',
      'data.saveQuality': '保存门禁',
      'data.validate': '校验',
      'data.qualityOk': '质量门禁通过',
      'data.qualityErrors': '质量门禁未通过',
      'data.manifest': '清单',
      'data.renamed': '数据集已重命名',
      'data.rename': '重命名',
      'data.renamePlaceholder': '新的数据集名',
      'data.delete': '删除',
      'data.deletedDatasets': '已删除数据集',
      'data.restore': '恢复',
      'data.compare': '对比版本',
      'data.compareRun': '查看差异',
      'data.added': '新增',
      'data.removed': '移除',
      'data.changed': '变更',
      'data.manage': '管理',
      'data.close': '收起',
      'panel.emptySessions': '还没有协同会话。先点“协同”创建一个。',
      'panel.pending': '单方已授权（通信仍被拒绝）',
      'panel.oneSided': '单方已授权',
      'panel.complete': '补齐双方',
      'panel.authorize': '为双方授权',
      'panel.revoke': '撤销',
      'panel.confirmRevoke': '确认撤销',
      'panel.refresh': '刷新',
      'panel.loading': '加载中…',
      'panel.metadataUnavailable': '会话元数据尚未就绪，暂不可选择',
      'panel.selectTwo': '请选择两个协同会话。',
      'panel.authorizedNotice': '双方已授权。',
      'panel.revokedNotice': '已撤销双方授权。',
      'panel.error': '操作失败',
      'panel.running': '运行中',
      'auth.open': '打开协同授权',
      'base.menu': '设置会话提示词',
      'copy.title': '复制会话名',
      'sessionId.copy': '复制会话 ID',
      'sessionId.copied': '已复制会话 ID',
      'copy.done': '会话名已复制',
      'copy.failed': '复制失败，请重试',
      'base.title': '会话提示词',
      'base.session': '会话',
      'base.description': '这条会话提示词会注入当前协同会话后续的每一轮，可用于设定角色和约束。',
      'base.placeholder': '例如：你是代码审查员；只审查，不修改文件；回答使用中文。',
      'base.save': '保存',
      'base.cancel': '取消',
      'base.saving': '保存中…',
      'base.loading': '加载中…',
      'base.error': '操作失败',
      'base.heroButton': '设置提示词',
      'board.title': '任务看板',
      'board.tasksTitle': '任务列表',
      'board.tasksGuide': '查看 supervisor 的任务与子任务',
      'board.tasksGuideCount': '{active} 个进行中 · {total} 个任务',
      'board.workersTitle': '注册中心',
      'board.workersGuide': '查看已登记的协同会话与能力',
      'board.workersGuideCount': '{total} 个已登记会话',
      'board.allProjects': '全部任务',
      'board.capabilityBoard': '能力登记',
      'board.open': '任务',
      'board.workers': '已 offer 的协同会话',
      'board.available': '未 offer 的协同会话',
      'board.offer': 'Offer',
      'board.auditorOffer': '审计',
      'board.offerWorker': 'Worker',
      'board.offerWorkerDesc': '执行任务并交付产物',
      'board.offerAuditor': 'Auditor',
      'board.offerAuditorDesc': '只读审计产物并提交报告',
      'board.emptyAvailable': '没有可 offer 的协同会话。',
      'board.tasks': '子任务',
      'board.conflicts': '待审批冲突',
      'board.approve': '批准',
      'board.reject': '拒绝',
      'board.projects': '任务',
      'board.schedule': '调度过程',
      'board.close': '关闭',
      'board.parentTask': '任务',
      'board.subtask': '子任务',
      'board.add': '登记功能会话',
      'board.capability': '能力名称',
      'board.description': '能力描述',
      'board.selectWorker': '选择功能会话',
      'board.register': '登记',
      'board.unlink': '注销',
      'board.refresh': '刷新',
      'board.locate': '定位到对话',
      'board.sourceLive': '实时能力',
      'board.sourceOverride': '固定能力',
      'board.changed': '能力已更新',
      'board.pin': '固定当前',
      'board.viewDetails': '查看会话详情',
      'board.detailsTitle': '会话能力详情',
      'board.description': '能力描述',
      'board.workerId': '会话 ID',
      'board.source': '能力来源',
      'board.version': '能力版本',
      'board.noDescription': '未填写能力描述。',
      'board.close': '关闭',
      'board.pinnedNotice': '已固定当前能力。',
      'board.liveNotice': '已切换为实时能力。',
      'board.requests': '已接收请求',
      'board.emptyRequests': '还没有已接收请求。',
      'board.requester': '请求方',
      'board.worker': '处理方',
      'board.noLinkedTask': '该请求尚未创建任务。',
      'board.prevPage': '上一页',
      'board.nextPage': '下一页',
      'preset.collabName': '协同会话',
      'preset.collabDescription': '拥有独立的 .dsh-collab 工作目录、共享的 comm/ 目录和仅本会话可访问的 private/ 目录，并提供经过身份验证的会话间通信工具。',
      'preset.supervisorName': '超级会话',
      'preset.supervisorDescription': '负责拆解需求、把子任务分派给已登记的功能会话、核验结果并完成交付；不提供任何实现类工具。',
      'board.taskDetail': '子任务详情',
      'board.close': '关闭',
      'board.noResult': '暂无结果。',
      'status.pending': '待处理',
      'status.accepted': '已受理',
      'status.rejected': '已拒绝',
      'status.expired': '已过期',
      'status.cancelled': '已取消',
      'status.delivered': '已交付',
      'status.created': '待分配',
      'status.assigned': '已分配',
      'status.running': '执行中',
      'status.done': '已完成',
      'status.failed': '失败',
      'status.open': '进行中',
      'status.closed': '已关闭',
      'board.search': '搜索能力描述',
      'board.searchEmpty': '无匹配内容。',
      'board.expand': '展开',
      'board.collapse': '收起',
      'board.useLive': '使用实时',
      'board.noLocation': '该任务没有可定位的对话记录。',
      'board.notFound': '未找到对应的对话位置，可能尚未加载。',
      'board.emptyWorkers': '还没有登记功能会话。',
      'board.emptyTasks': '还没有子任务。',
      'board.remoteOnly': '只看远程',
      'board.remote': '远程',
      'board.loading': '加载中…',
      'board.open': '任务',
      'board.openTitle': '打开 supervisor 任务面板',
      'board.overdue': '已超期',
      'board.error': '操作失败',
      'board.registerHint': '登记会同时完成双向通信授权；Phase 1 只开放被指派（offer）。',
      'board.confirmUnlink': '注销该功能会话并撤销通信授权？',
    }
    const EN = {
      'entry.short': 'Collab',
      'entry.label': 'New collab session',
      'entry.hint': 'Start a collab or supervisor session in the current Workspace',
      'entry.noWorkspace': 'Open a workspace first.',
      'entry.notReady': 'Workspaces are still loading; try again in a moment.',
      'entry.createFailed': 'Could not start the collab session; try again.',
      'entry.menuCollab': 'Collab session',
      'entry.menuSupervisor': 'Supervisor session',
      'panel.label': 'Collab access',
      'registry.tab': 'Remote registry',
      'registry.title': 'Remote registry',
      'registry.sessions': 'Remote sessions',
      'registry.tasks': 'Local remote tasks',
      'registry.tabSessions': 'Sessions',
      'registry.tabTasks': 'Tasks',
      'registry.tabConnection': 'Connection',
      'registry.connection': 'Connection details',
      'registry.mode': 'Mode',
      'registry.registryUrl': 'Registry URL',
      'registry.namespace': 'Namespace',
      'registry.dataUrl': 'Data Gateway',
      'registry.adminOpen': 'Open admin page',
      'registry.empty': 'No remote sessions yet.',
      'registry.off': 'Remote mode is off, or the registry is unavailable.',
      'registry.refresh': 'Refresh',
      'registry.target': 'Target',
      'registry.direction': 'Direction',
      'registry.status': 'Status',
      'registry.filter': 'Filter',
      'registry.all': 'All',
      'registry.allSessions': 'All sessions',

      'registry.prev': 'Previous',
      'registry.next': 'Next',
      'registry.metrics': 'Polling: attempts {attempts} · hits {results} · 404 {misses} · errors {errors}',
      'registry.sla': 'Completed {completed} · failed {failed} · cancelled {cancelled} · success {rate}% · p50 {p50}ms · p95 {p95}ms',
      'registry.window': 'Window',
      'registry.window1h': '1 hour',
      'registry.window24h': '24 hours',
      'registry.window7d': '7 days',





      'panel.title': 'Collab access',
      'panel.description': 'Only collab sessions can message each other, and authorization is bilateral: both sides must authorize before communication works. The upper section lists fully authorized pairs (and one-sided grants still waiting for the other side); the lower section lists collab sessions. Select two collab sessions to authorize both sides.',
      'panel.pairs': 'Authorized pairs (both sides)',
      'panel.pairsTab': 'Authorized pairs',
      'panel.sessionsTab': 'Collab sessions',
      'panel.sessions': 'Collab sessions',
      'panel.emptyPairs': 'No pair has both sides authorized yet.',
      'data.title': 'Shared data',
      'data.desc': 'Manage datasets owned by this supervisor.',
      'data.supervisorOnly': 'Only a supervisor session can manage shared data.',
      'data.datasets': 'My datasets',
      'data.tabFiles': 'Files',
      'data.tabRounds': 'Rounds',
      'data.tabAccess': 'Sharing & quality',
      'data.tabSettings': 'Settings',
      'data.manifestShow': 'Generate manifest',
      'data.qualityGate': 'Quality gate',
      'data.filePreview': 'File preview',
      'data.actions': 'Actions',
      'data.namePlaceholder': 'dataset-name',
      'data.create': 'Create dataset',
      'data.created': 'Dataset created',
      'data.empty': 'No datasets yet.',
      'data.deprecate': 'Deprecate',
      'data.confirmYes': 'Confirm deprecate',
      'data.cancel': 'Cancel',
      'data.freshness': 'Freshness',
      'data.version': 'Version',
      'data.round': 'Round',
      'data.freshUnknown': 'Freshness not set',
      'data.emptyTree': 'Directory is empty',
      'data.ownerConfig': 'Data roles',
      'data.prefix': 'Dataset prefix',
      'data.prefixPlaceholder': 'e.g. us-equity',
      'data.savePrefix': 'Save prefix',
      'data.prefixSaved': 'Prefix saved',
      'data.writer': 'Writer',
      'data.auditor': 'Auditor',
      'data.auditPolicy': 'Audit policy',
      'data.policyAll': 'All approve',
      'data.policyAny': 'Any approve',
      'data.policyMajority': 'Majority',
      'data.noRounds': 'No audit rounds yet',
      'data.archived': 'archived',
      'data.sharedWithMe': 'Shared with me',
      'data.owner': 'Owner',
      'data.sharedWith': 'Shared with',
      'data.share': 'Add',
      'data.saveQuality': 'Save gates',
      'data.validate': 'Validate',
      'data.qualityOk': 'Quality gates passed',
      'data.qualityErrors': 'Quality gates failed',
      'data.manifest': 'Manifest',
      'data.renamed': 'Dataset renamed',
      'data.rename': 'Rename',
      'data.renamePlaceholder': 'new dataset name',
      'data.delete': 'Delete',
      'data.deletedDatasets': 'Deleted datasets',
      'data.restore': 'Restore',
      'data.compare': 'Compare versions',
      'data.compareRun': 'Show diff',
      'data.added': 'Added',
      'data.removed': 'Removed',
      'data.changed': 'Changed',
      'data.manage': 'Manage',
      'data.close': 'Close',
      'panel.emptySessions': 'No collab sessions yet. Create one with Collab.',
      'panel.pending': 'One-sided grants (communication still refused)',
      'panel.oneSided': 'One-sided',
      'panel.complete': 'Authorize both',
      'panel.authorize': 'Authorize both sides',
      'panel.revoke': 'Revoke',
      'panel.confirmRevoke': 'Confirm revoke',
      'panel.refresh': 'Refresh',
      'panel.loading': 'Loading…',
      'panel.metadataUnavailable': 'Session metadata is not ready yet',
      'panel.selectTwo': 'Select exactly two collab sessions.',
      'panel.noControl': 'Open a collab session first.',
      'panel.authorizedNotice': 'Both sides authorized.',
      'panel.revokedNotice': 'Both sides revoked.',
      'panel.error': 'Operation failed',
      'panel.running': 'Running',
      'auth.open': 'Open Collab access',
      'base.menu': 'Set session prompt',
      'copy.title': 'Copy session name',
      'sessionId.copy': 'Copy session id',
      'sessionId.copied': 'Session id copied',
      'copy.done': 'Session name copied',
      'copy.failed': 'Copy failed; try again',
      'base.title': 'Session prompt',
      'base.session': 'Session',
      'base.description': 'This session prompt is injected into every subsequent turn of the current collaboration session; use it for a role and constraints.',
      'base.placeholder': 'For example: You are a code reviewer. Only review; never edit files. Answer in Chinese.',
      'base.save': 'Save',
      'base.cancel': 'Cancel',
      'base.saving': 'Saving…',
      'base.loading': 'Loading…',
      'base.error': 'Operation failed',
      'base.heroButton': 'Set prompt',
      'board.title': 'Task board',
      'board.tasksTitle': 'Task list',
      'board.workersTitle': 'Registration center',
      'board.allProjects': 'All tasks',
      'board.capabilityBoard': 'Capabilities',
      'board.open': 'Tasks',
      'board.workers': 'Offered collaboration sessions',
      'board.available': 'Collaboration sessions not offered',
      'board.offer': 'Offer',
      'board.auditorOffer': 'Auditor',
      'board.offerWorker': 'Worker',
      'board.offerWorkerDesc': 'Execute tasks and publish artifacts',
      'board.offerAuditor': 'Auditor',
      'board.offerAuditorDesc': 'Review artifacts read-only and report',
      'board.emptyAvailable': 'No collaboration sessions available to offer.',
      'board.tasks': 'Subtasks',
      'board.conflicts': 'Pending conflicts',
      'board.approve': 'Approve',
      'board.reject': 'Reject',
      'board.projects': 'Tasks',
      'board.schedule': 'Scheduling history',
      'board.close': 'Close',
      'board.parentTask': 'Task',
      'board.subtask': 'Subtask',
      'board.add': 'Register worker',
      'board.capability': 'Capability name',
      'board.description': 'Capability description',
      'board.selectWorker': 'Select a functional session',
      'board.register': 'Register',
      'board.unlink': 'Unregister',
      'board.refresh': 'Refresh',
      'board.locate': 'Locate in conversation',
      'board.sourceLive': 'Live capability',
      'board.sourceOverride': 'Pinned capability',
      'board.changed': 'Capability updated',
      'board.pin': 'Pin current',
      'board.viewDetails': 'View session details',
      'board.detailsTitle': 'Session capability details',
      'board.description': 'Capability description',
      'board.workerId': 'Session ID',
      'board.source': 'Capability source',
      'board.version': 'Capability version',
      'board.noDescription': 'No capability description provided.',
      'board.close': 'Close',
      'board.pinnedNotice': 'Capability pinned.',
      'board.liveNotice': 'Switched to live capability.',
      'board.requests': 'Received requests',
      'board.emptyRequests': 'No received requests yet.',
      'board.requester': 'Requester',
      'board.worker': 'Worker',
      'board.noLinkedTask': 'No task has been created for this request yet.',
      'board.prevPage': 'Previous',
      'board.nextPage': 'Next',
      'preset.collabName': 'Collab session',
      'preset.collabDescription': 'A session with its own .dsh-collab working directory, a shared comm/ directory, a session-only private/ directory, and authenticated session-to-session messaging.',
      'preset.supervisorName': 'Supervisor session',
      'preset.supervisorDescription': 'Coordinates requirements, assigns subtasks to registered functional sessions, verifies results, and delivers. It has no implementation tools.',
      'board.taskDetail': 'Subtask details',
      'board.close': 'Close',
      'board.noResult': 'No result yet.',
      'status.pending': 'Pending',
      'status.accepted': 'Accepted',
      'status.rejected': 'Rejected',
      'status.expired': 'Expired',
      'status.cancelled': 'Cancelled',
      'status.delivered': 'Delivered',
      'status.created': 'Unassigned',
      'status.assigned': 'Assigned',
      'status.running': 'Running',
      'status.done': 'Done',
      'status.failed': 'Failed',
      'status.open': 'Open',
      'status.closed': 'Closed',
      'board.search': 'Search capability description',
      'board.searchEmpty': 'No matching content.',
      'board.expand': 'Expand',
      'board.collapse': 'Collapse',
      'board.useLive': 'Use live',
      'board.noLocation': 'This task has no recorded conversation position.',
      'board.notFound': 'The conversation position is not loaded yet.',
      'board.emptyWorkers': 'No functional sessions registered yet.',
      'board.emptyTasks': 'No subtasks yet.',
      'board.remoteOnly': 'Remote only',
      'board.remote': 'Remote',
      'board.loading': 'Loading…',
      'board.open': 'Tasks',
      'board.openTitle': 'Open the supervisor task panel',
      'board.overdue': 'overdue',
      'board.error': 'Operation failed',
      'board.registerHint': 'Registration also authorizes the communication pair; Phase 1 exposes offer only.',
      'board.confirmUnlink': 'Unregister this worker and revoke its communication authorization?',
    }

    const FALLBACK = EN
    function fallbackT(key) {
      return FALLBACK[key] ?? key
    }
    const selectSnapshot = snapshot => snapshot

    function isCollabSummary(summary, state) {
      if (summary === undefined) return false
      const values = summary.projectionValues ?? state?.projectionsBySession?.[summary.id]?.values
      const preset = values?.agentPreset
      return preset === 'collab' || preset === 'supervisor'
    }

    const collabDirectoryStore = {
      records: new Map(),
      listeners: new Set(),
      version: 0,
      ready: false,
      subscribe: listener => {
        collabDirectoryStore.listeners.add(listener)
        return () => collabDirectoryStore.listeners.delete(listener)
      },
      getVersion: () => collabDirectoryStore.version,
      get: id => collabDirectoryStore.records.get(id),
      list: () => [...collabDirectoryStore.records.values()],
      applySnapshot: (entries, ready = false) => {
        let changed = false
        const nextRecords = new Map()
        for (const entry of Array.isArray(entries) ? entries : []) {
          if (typeof entry?.sessionId !== 'string') continue
          const next = {
            sessionId: entry.sessionId,
            title: typeof entry.title === 'string' && entry.title.length > 0 ? entry.title : null,
            preset: entry.preset,
            archived: entry.archived === true,
            online: entry.online === true,
            metadataReady: entry.metadataReady === true,
          }
          const previous = collabDirectoryStore.records.get(next.sessionId)
          nextRecords.set(next.sessionId, next)
          if (previous?.title !== next.title
            || previous?.preset !== next.preset
            || previous?.archived !== next.archived
            || previous?.metadataReady !== next.metadataReady
            || previous?.online !== next.online) changed = true
        }
        changed = changed || nextRecords.size !== collabDirectoryStore.records.size
        collabDirectoryStore.records = nextRecords
        if (ready !== collabDirectoryStore.ready) { collabDirectoryStore.ready = ready; changed = true }
        if (changed) {
          collabDirectoryStore.version += 1
          for (const listener of collabDirectoryStore.listeners) listener()
        }
      },
    }

    function collabSessionSummaries(state, preset) {
      return (state?.ids ?? [])
        .map(id => state.byId[id])
        .filter(summary => summary !== undefined
          && summary.origin !== 'subagent'
          && isCollabSummary(summary, state)
          && (preset === undefined || (summary.projectionValues ?? state.projectionsBySession?.[summary.id]?.values)?.agentPreset === preset))
    }

    const CSS = [
      '.dsh-collab-new-stack{display:flex;flex-direction:column;align-items:stretch;gap:6px;width:100%;min-width:0}',
      '.dsh-collab-new-stack[data-wide="false"]{width:36px;align-items:flex-start;gap:4px}',
      '.dsh-collab-new-owner{display:flex;align-items:center;width:100%;min-width:0}',
      '.dsh-collab-new-owner>*{flex:1 1 auto;min-width:0}',
      '.dsh-collab-new-cell{position:relative;flex:0 0 auto;display:flex;flex-direction:column;gap:4px;min-width:0;width:100%}',
      '.dsh-collab-new-button{position:relative;display:flex;align-items:center;justify-content:center;gap:8px;width:100%;height:38px;padding:8px 12px;margin:0;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-button-elevated-fill,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;font-weight:500;line-height:22px;cursor:pointer;overflow:hidden}',
      '.dsh-collab-new-button[data-wide="false"]{width:36px;height:36px;padding:0;gap:0;border-color:transparent;background:transparent}',
      'html[data-platform="darwin"] .dsh-collab-new-button[data-wide="true"]{background:var(--dsw-specific-sidebar-glass-fill,var(--dsw-alias-button-elevated-fill))}',
      '.dsh-collab-new-button[data-error="true"]{border-color:var(--dsw-alias-state-error-primary)}',
      '.dsh-collab-new-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-new-alert{max-width:180px;font-size:11px;line-height:15px;color:var(--dsw-alias-state-error-primary)}',
      '.dsh-collab-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      '@media (hover:hover){.dsh-collab-new-button:hover{background:var(--dsw-alias-button-floating-hover,var(--dsw-alias-bg-layer-2))}}',
      '@media (hover:hover){.dsh-collab-new-button[data-wide="false"]:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}}',
      '@media (hover:hover){html[data-platform="darwin"] .dsh-collab-new-button[data-wide="true"]:hover{background:var(--dsw-specific-sidebar-glass-hover,var(--dsw-alias-button-floating-hover))}}',
      '.dsh-collab-new-menu-backdrop{position:fixed;inset:0;z-index:1000;background:transparent}',
      '.dsh-collab-new-menu{position:fixed;z-index:1001;min-width:180px;padding:4px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 32px rgba(0,0,0,.18)}',
      '.dsh-collab-new-menu-item{display:flex;align-items:center;justify-content:center;width:100%;padding:7px 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;font-weight:600;text-align:center;cursor:pointer}',
      '.dsh-collab-new-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-new-button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:-2px}',
    ].join('')

    /** Two linked speech bubbles; inherits the button's text color. */
    function CollabIcon({ size }) {
      return h('svg', {
        viewBox: '0 0 36 36',
        width: size,
        height: size,
        'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
      h('path', {
        d: 'M5.5 10.2A3.2 3.2 0 0 1 8.7 7h8.6a3.2 3.2 0 0 1 3.2 3.2v5.6a3.2 3.2 0 0 1-3.2 3.2h-4.9l-4 3.1a1 1 0 0 1-1.6-.8v-2.4a3.2 3.2 0 0 1-1.9-2.9z',
        fill: 'currentColor',
      }),
      h('path', {
        d: 'M14.5 21.6a3.2 3.2 0 0 1 3.2-3.2h7.6a3.2 3.2 0 0 1 3.2 3.2v4.6a3.2 3.2 0 0 1-3.2 3.2h-1v2.6a1 1 0 0 1-1.6.8l-3.3-3.4h-1.7a3.2 3.2 0 0 1-3.2-3.2z',
        fill: 'currentColor',
        opacity: 0.55,
      }))
    }

    function CollabNewSessionControls(props) {
      const wide = props.wide === true
      const t = typeof props.t === 'function'
        ? props.t
        : (typeof props.translate === 'function' ? props.translate : fallbackT)
      const workspace = props.useWorkspaces(selectSnapshot)
      const sessions = props.useSessions(selectSnapshot)
      const workspaceCount = workspace?.items?.length ?? 0
      const workspaceReady = workspace?.phase === 'ready'
      const sessionsReady = sessions?.phase === 'ready'
      const [error, setError] = React.useState(null)
      const [menuOpen, setMenuOpen] = React.useState(false)
      const [menuPos, setMenuPos] = React.useState(null)
      const buttonRef = React.useRef(null)
      const menuRef = React.useRef(null)
      const menuId = React.useId()
      const alertId = React.useId()
      const label = t('entry.label')
      const hint = t('entry.hint')

      React.useEffect(() => {
        if (workspaceReady && sessionsReady && workspaceCount > 0) setError(null)
      }, [workspaceReady, sessionsReady, workspaceCount])

      React.useEffect(() => {
        if (!menuOpen) return undefined
        const first = menuRef.current?.querySelector('[role="menuitem"]')
        if (first !== undefined) first.focus()
        const close = () => { setMenuOpen(false); buttonRef.current?.focus() }
        window.addEventListener('resize', close)
        return () => window.removeEventListener('resize', close)
      }, [menuOpen])

      const moveMenuFocus = (event) => {
        const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])]
        if (items.length === 0) return
        const index = items.indexOf(document.activeElement)
        let next = index
        if (event.key === 'ArrowDown') next = (index + 1) % items.length
        else if (event.key === 'ArrowUp') next = index <= 0 ? items.length - 1 : index - 1
        else if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = items.length - 1
        else return
        event.preventDefault()
        items[next].focus()
      }

      const openMenu = () => {
        if (!workspaceReady || !sessionsReady) {
          setError({ key: 'notReady' })
          return
        }
        if (workspaceCount < 1) {
          setError({ key: 'noWorkspace' })
          return
        }
        setError(null)
        const rect = buttonRef.current?.getBoundingClientRect()
        const width = Math.max(rect?.width ?? 180, 180)
        const maxLeft = typeof window === 'undefined' ? 0 : Math.max(8, window.innerWidth - width - 8)
        const left = Math.min(rect?.left ?? 8, maxLeft)
        setMenuPos({ left, top: (rect?.bottom ?? 0) + 4, width })
        setMenuOpen(true)
      }

      const launch = (preset) => {
        setMenuOpen(false)
        try {
          props.start(preset)
        } catch (failure) {
          console.error('[collab-sessions] could not start a session:', failure)
          const detail = failure instanceof Error ? failure.message : String(failure)
          setError({
            key: 'createFailed',
            detail: detail.length > 200 ? `${detail.slice(0, 200)}…` : detail,
          })
        }
      }

      const errorText = error === null
        ? undefined
        : t(`entry.${error.key}`) + (error.detail === undefined ? '' : ` (${error.detail})`)
      const button = h('button', {
        ref: buttonRef,
        type: 'button',
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen ? 'true' : 'false',
        'aria-controls': menuOpen ? menuId : undefined,
        title: errorText ?? hint,
        'aria-label': label,
        'aria-invalid': error === null ? undefined : 'true',
        'aria-describedby': error === null ? undefined : alertId,
        'data-wide': wide ? 'true' : 'false',
        'data-error': error === null ? 'false' : 'true',
        'data-collab-entry': 'true',
        className: 'dsh-collab-new-button',
        onClick: openMenu,
        onKeyDown: (event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          if (menuOpen) menuRef.current?.querySelector('[role="menuitem"]')?.focus()
          else openMenu()
        },
      },
      h(CollabIcon, { size: wide ? 16 : 18 }),
      wide ? h('span', { className: 'dsh-collab-new-label' }, t('entry.label')) : null)

      const alert = errorText === undefined
        ? null
        : h('span', {
            id: alertId,
            role: 'alert',
            className: wide ? 'dsh-collab-new-alert' : 'dsh-collab-sr',
          }, errorText)

      const menu = menuOpen && menuPos !== null
        ? h(React.Fragment, null,
            h('div', { className: 'dsh-collab-new-menu-backdrop', onClick: () => setMenuOpen(false) }),
            h('div', {
              ref: menuRef,
              id: menuId,
              className: 'dsh-collab-new-menu',
              role: 'menu',
              style: { left: menuPos.left, top: menuPos.top, width: menuPos.width },
              onKeyDown: (event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setMenuOpen(false)
                  buttonRef.current?.focus()
                  return
                }
                moveMenuFocus(event)
              },
            },
            h('button', {
              type: 'button',
              role: 'menuitem',
              tabIndex: -1,
              className: 'dsh-collab-new-menu-item',
              onClick: () => launch('collab'),
            }, t('entry.menuCollab')),
            h('button', {
              type: 'button',
              role: 'menuitem',
              tabIndex: -1,
              className: 'dsh-collab-new-menu-item',
              onClick: () => launch('supervisor'),
            }, t('entry.menuSupervisor'))))
        : null
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', {
          className: 'dsh-collab-new-stack',
          'data-wide': wide ? 'true' : 'false',
        },
        h('div', { className: 'dsh-collab-new-owner' }, props.children),
        h('div', { className: 'dsh-collab-new-cell' }, button, alert)),
        menu)
    }

    const AUTH_CSS = [
      '.dsh-collab-auth{display:flex;flex-direction:column;gap:16px;padding:22px 24px;max-width:860px;margin:0 auto;box-sizing:border-box;height:100%;min-height:0;overflow:hidden;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.dsh-collab-auth-head{flex:none;display:flex;flex-direction:column;gap:4px}',
      '.dsh-collab-auth-title{margin:0;font-size:18px;line-height:24px;font-weight:600}',
      '.dsh-collab-auth-desc{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-collab-auth-card{border:0.5px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:14px;display:flex;flex-direction:column;gap:8px;min-height:0;flex:none}',
      '.dsh-collab-auth-card[data-grow="true"]{flex:1 1 auto;min-height:0}',
      '.dsh-collab-auth-tabs-row{flex:none;display:flex;align-items:center;gap:4px;border-bottom:0.5px solid var(--dsw-alias-border-l1);padding-bottom:8px}',
      '.dsh-collab-auth-tabs{display:flex;align-items:center;gap:4px;min-width:0}',
      '.dsh-collab-auth-tabs-actions{margin-left:auto;display:flex;align-items:center;gap:6px}',
      '.dsh-collab-auth-body{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px}',
      '.dsh-collab-auth-tab{height:30px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dsh-collab-auth-tab:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-auth-tab[data-active="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);font-weight:600}',
      '.dsh-collab-auth-content{flex:1;min-height:0;display:flex;flex-direction:column}',
      '.dsh-collab-auth-content>.dsh-collab-auth-card{flex:1 1 auto;min-height:0;max-height:none}',
      '.dsh-collab-auth-list{display:flex;flex-direction:column;gap:2px;min-height:0;flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding-right:2px}',
      '.dsh-collab-auth-footer{flex:none;display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding-top:8px;margin-top:2px;border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.dsh-collab-auth-hint{flex:1 1 180px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-collab-auth-muted{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}',
      '.dsh-collab-auth-row[data-metadata-ready="false"]{opacity:.45;cursor:not-allowed}',
      '.dsh-collab-auth-row{display:flex;align-items:center;gap:8px;padding:8px;border-radius:8px;min-width:0}',
      '.dsh-collab-auth-row:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-auth-row input{flex:none;margin:0;accent-color:var(--dsw-alias-brand-primary)}',
      '.dsh-collab-auth-title-cell{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-auth-id{flex:none;color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-mono,monospace);font-size:11px}',
      '.dsh-collab-auth-badge{flex:none;padding:1px 7px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.dsh-collab-auth-dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}',
      '.dsh-collab-auth-pair{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-auth-button{flex:none;height:28px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dsh-collab-auth-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '.dsh-collab-auth-button:disabled{opacity:.45;cursor:default}',
      '.dsh-collab-auth-button[data-danger="true"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
      '.dsh-collab-auth-button[data-primary="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-auth-button[data-primary="true"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));border-color:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-auth-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}',
      '.dsh-collab-auth-notice{margin:0;color:var(--dsw-alias-state-success-primary);font-size:12px;line-height:18px}',
      '.dsh-collab-auth-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}',
    ].join('')

    function shortId(id) {
      return typeof id === 'string' && id.length > 20 ? `${id.slice(0, 12)}…${id.slice(-4)}` : String(id)
    }

    /**
     * One resolver for the metadata every collab surface needs. The Host
     * directory is authoritative; a live Session snapshot fills the short gap
     * before the directory snapshot arrives.
     */
    function sessionMeta(id, state) {
      const entry = collabDirectoryStore.get(id)
      const summary = state?.byId?.[id]
      const projections = summary?.projectionValues ?? state?.projectionsBySession?.[id]?.values
      const title = entry?.title ?? (typeof summary?.displayTitle === 'string' && summary.displayTitle.length > 0 ? summary.displayTitle : null)
      return {
        title,
        preset: entry?.preset ?? projections?.agentPreset ?? null,
        metadataReady: entry?.metadataReady === true,
        archived: entry?.archived === true,
        online: entry?.online === true,
      }
    }

    function sessionTitle(id, state) {
      return sessionMeta(id, state).title ?? shortId(id)
    }

    function sessionPreset(id, state) {
      return sessionMeta(id, state).preset
    }

    /** A small network/database glyph for the remote registry. */
    function CollabRegistryIcon({ size = 12 }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        style: { display: 'inline-block', flex: 'none', verticalAlign: 'middle' },
      },
      h('rect', { x: 3, y: 4, width: 7, height: 6, rx: 1.4, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }),
      h('rect', { x: 14, y: 14, width: 7, height: 6, rx: 1.4, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }),
      h('path', { d: 'M10 7h4a3 3 0 0 1 3 3v4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }),
      h('circle', { cx: 10, cy: 17, r: 1.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }))
    }

    /** Shield with two linked nodes: authorization management. */
    function CollabAuthIcon({ size }) {
      return h('svg', {
        viewBox: '0 0 36 36', width: size, height: size, 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
      h('path', {
        d: 'M18 5.5 7.5 9.6v7.2c0 5.9 4.3 11.2 10.5 13.7 6.2-2.5 10.5-7.8 10.5-13.7V9.6z',
        fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinejoin: 'round',
      }),
      h('circle', { cx: 14, cy: 18, r: 2.2, fill: 'currentColor' }),
      h('circle', { cx: 22, cy: 18, r: 2.2, fill: 'currentColor' }),
      h('path', { d: 'M16.2 18h3.6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }))
    }

    function CollabAuthPanel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const sessions = props.useSessions(selectSnapshot)
      const titleOf = id => sessionTitle(id, sessions)
      const [pairs, setPairs] = React.useState([])
      const [pendingGrants, setPendingGrants] = React.useState([])
      React.useSyncExternalStore(collabDirectoryStore.subscribe, collabDirectoryStore.getVersion)
      const roots = collabDirectoryStore.list().map(entry => ({
        id: entry.sessionId,
        displayTitle: sessionTitle(entry.sessionId, sessions),
        metadataReady: entry.metadataReady === true,
      }))
      const directoryReady = collabDirectoryStore.ready
      const sorted = [...roots].sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
      const [activeTab, setActiveTab] = React.useState('pairs')
      const [selected, setSelected] = React.useState([])
      const [loading, setLoading] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [confirmRevoke, setConfirmRevoke] = React.useState(null)


      const run = async (operation) => {
        const result = await operation()
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
        return result.value
      }
      const mountedRef = React.useRef(true)
      const requestSeqRef = React.useRef(0)
      React.useEffect(() => () => { mountedRef.current = false }, [])

      const loadSnapshot = async (showLoading) => {
        const seq = requestSeqRef.current + 1
        requestSeqRef.current = seq
        if (showLoading) setLoading(true)
        setError(null)
        try {
          const next = await run(() => props.auth.list())
          if (!mountedRef.current || seq !== requestSeqRef.current) return
          setPairs(next.pairs)
          setPendingGrants(next.pending)
          collabDirectoryStore.applySnapshot(next.sessions, next.ready === true)
        } catch (failure) {
          if (!mountedRef.current || seq !== requestSeqRef.current) return
          setError(`${t('panel.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          if (mountedRef.current && seq === requestSeqRef.current) setLoading(false)
        }
      }

      React.useEffect(() => {
        void loadSnapshot(true)
        const onChanged = () => { void loadSnapshot(false) }
        window.addEventListener('dsh-collab-auth-changed', onChanged)
        return () => { window.removeEventListener('dsh-collab-auth-changed', onChanged) }
      }, [])

      React.useEffect(() => {
        const timer = window.setInterval(() => { void loadSnapshot(false) }, 3000)
        return () => window.clearInterval(timer)
      }, [])

      const rootIds = sorted.map(summary => summary.id).join('|')
      React.useEffect(() => {
        setSelected(current => current.filter(id => sorted.some(summary => summary.id === id)))
      }, [rootIds])

      const toggle = (id) => {
        setNotice(null)
        setError(null)
        setConfirmRevoke(null)
        setSelected(current => current.includes(id)
          ? current.filter(item => item !== id)
          : (current.length >= 2 ? [current[1], id] : [...current, id]))
      }

      const authorize = async () => {
        setConfirmRevoke(null)
        if (selected.length !== 2) {
          setError(t('panel.selectTwo'))
          return
        }
        if (!selected.every(id => sorted.some(summary => summary.id === id))) {
          setSelected([])
          setError(t('panel.selectTwo'))
          return
        }
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const next = await run(() => props.auth.authorize(selected[0], selected[1]))
          setPairs(next.pairs)
          setPendingGrants(next.pending)
          setSelected([])
          setActiveTab('pairs')
          setNotice(t('panel.authorizedNotice'))
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('dsh-collab-auth-changed'))
        } catch (failure) {
          setError(`${t('panel.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const revoke = async (pair) => {
        setConfirmRevoke(null)
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const next = await run(() => props.auth.revoke(pair.a, pair.b))
          setPairs(next.pairs)
          setPendingGrants(next.pending)
          setNotice(t('panel.revokedNotice'))
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('dsh-collab-auth-changed'))
        } catch (failure) {
          setError(`${t('panel.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const authorizePair = async (a, b) => {
        setConfirmRevoke(null)
        setBusy(true)
        setError(null)
        setNotice(null)
        try {
          const next = await run(() => props.auth.authorize(a, b))
          setPairs(next.pairs)
          setPendingGrants(next.pending)
          setActiveTab('pairs')
          setNotice(t('panel.authorizedNotice'))
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('dsh-collab-auth-changed'))
        } catch (failure) {
          setError(`${t('panel.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const refresh = async () => {
        setConfirmRevoke(null)
        await loadSnapshot(true)
      }

      const hint = loading
        ? t('panel.loading')
        : (selected.length === 2 ? null : t('panel.selectTwo'))

      const visiblePairs = pairs.filter(pair => (
        sorted.some(summary => summary.id === pair.a)
        && sorted.some(summary => summary.id === pair.b)
      ))
      const visiblePending = pendingGrants.filter(grant => (
        sorted.some(summary => summary.id === grant.from)
        && sorted.some(summary => summary.id === grant.to)
      ))
      const pairRows = visiblePairs.map(pair => h('div', {
        key: `${pair.a}|${pair.b}`,
        className: 'dsh-collab-auth-row',
      },
      h('span', { className: 'dsh-collab-auth-pair' },
        h('span', null, titleOf(pair.a)),
        h('span', { className: 'dsh-collab-auth-muted' }, '  ↔  '),
        h('span', null, titleOf(pair.b))),
      h('code', { className: 'dsh-collab-auth-id' }, `${shortId(pair.a)} ↔ ${shortId(pair.b)}`),
      h('button', {
        type: 'button',
        className: 'dsh-collab-auth-button',
        'data-danger': confirmRevoke === `pair:${pair.a}|${pair.b}` ? 'true' : 'false',
        disabled: busy,
        onClick: () => {
          const key = `pair:${pair.a}|${pair.b}`
          if (confirmRevoke !== key) { setConfirmRevoke(key); return }
          void revoke(pair)
        },
      }, confirmRevoke === `pair:${pair.a}|${pair.b}` ? t('panel.confirmRevoke') : t('panel.revoke'))))

      const pendingRows = visiblePending.map(grant => h('div', {
        key: `pending:${grant.from}|${grant.to}`,
        className: 'dsh-collab-auth-row',
      },
      h('span', { className: 'dsh-collab-auth-pair' }, `${titleOf(grant.from)} → ${titleOf(grant.to)}`),
      h('code', { className: 'dsh-collab-auth-id' }, `${shortId(grant.from)} → ${shortId(grant.to)}`),
      h('span', { className: 'dsh-collab-auth-badge' }, t('panel.oneSided')),
      h('button', {
        type: 'button',
        className: 'dsh-collab-auth-button',
        disabled: busy,
        onClick: () => { void authorizePair(grant.from, grant.to) },
      }, t('panel.complete')),
      h('button', {
        type: 'button',
        className: 'dsh-collab-auth-button',
        'data-danger': confirmRevoke === `pending:${grant.from}|${grant.to}` ? 'true' : 'false',
        disabled: busy,
        onClick: () => {
          const key = `pending:${grant.from}|${grant.to}`
          if (confirmRevoke !== key) { setConfirmRevoke(key); return }
          void revoke({ a: grant.from, b: grant.to })
        },
      }, confirmRevoke === `pending:${grant.from}|${grant.to}` ? t('panel.confirmRevoke') : t('panel.revoke'))))

      const sessionRows = sorted.length === 0
        ? [h('p', { key: directoryReady ? 'empty' : 'loading', className: 'dsh-collab-auth-muted' }, t(directoryReady ? 'panel.emptySessions' : 'panel.loading'))]
        : sorted.map(summary => h('label', {
            key: summary.id,
            className: 'dsh-collab-auth-row',
            'data-collab-preset': sessionPreset(summary.id, sessions) ?? '',
            'data-metadata-ready': summary.metadataReady ? 'true' : 'false',
            title: summary.metadataReady ? undefined : t('panel.metadataUnavailable'),
          },
          h('input', {
            type: 'checkbox',
            checked: selected.includes(summary.id),
            disabled: !summary.metadataReady,
            onChange: () => toggle(summary.id),
          }),
          h('span', { className: 'dsh-collab-auth-title-cell' }, summary.displayTitle),
          h('code', { className: 'dsh-collab-auth-id' }, shortId(summary.id)),
          (() => {
            const preset = sessionPreset(summary.id, sessions)
            return typeof preset === 'string' && preset.length > 0
              ? h('span', { className: 'dsh-collab-auth-badge' }, preset)
              : null
          })(),
          summary.running ? h('span', { className: 'dsh-collab-auth-dot', title: t('panel.running') }) : null))

      const pairCard = h('section', {
        className: 'dsh-collab-auth-card',
        'data-pairs': 'true',
        role: 'tabpanel',
        id: 'dsh-collab-auth-panel-pairs',
        'aria-labelledby': 'dsh-collab-auth-tab-pairs',
      },
      h('div', { className: 'dsh-collab-auth-list' },
        loading ? h('p', { className: 'dsh-collab-auth-muted' }, t('panel.loading')) : null,
        !loading && visiblePairs.length === 0 && visiblePending.length === 0
          ? h('p', { className: 'dsh-collab-auth-muted' }, t('panel.emptyPairs'))
          : null,
        ...pairRows,
        pendingRows.length === 0
          ? null
          : h('p', { className: 'dsh-collab-auth-muted', style: { marginTop: 6 } }, t('panel.pending')),
        ...pendingRows))

      const sessionCard = h('section', {
        className: 'dsh-collab-auth-card',
        'data-grow': 'true',
        role: 'tabpanel',
        id: 'dsh-collab-auth-panel-sessions',
        'aria-labelledby': 'dsh-collab-auth-tab-sessions',
      },
      h('div', { className: 'dsh-collab-auth-list' }, ...sessionRows),
      h('div', { className: 'dsh-collab-auth-footer' },
        hint === null ? null : h('span', { className: 'dsh-collab-auth-hint' }, hint),
        h('span', { className: 'dsh-collab-auth-id' }, `${selected.length}/2`),
        h('button', {
          type: 'button',
          className: 'dsh-collab-auth-button',
          'data-primary': 'true',
          disabled: busy || selected.length !== 2,
          onClick: () => { void authorize() },
        }, t('panel.authorize'))))

      const tabButton = (id, label, count) => h('button', {
        type: 'button',
        role: 'tab',
        id: `dsh-collab-auth-tab-${id}`,
        'aria-controls': `dsh-collab-auth-panel-${id}`,
        className: 'dsh-collab-auth-tab',
        'data-active': activeTab === id ? 'true' : 'false',
        'aria-selected': activeTab === id ? 'true' : 'false',
        onClick: () => setActiveTab(id),
        onKeyDown: (event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const next = activeTab === 'pairs' ? 'sessions' : 'pairs'
          setActiveTab(next)
          window.requestAnimationFrame(() => {
            document.getElementById(`dsh-collab-auth-tab-${next}`)?.focus()
          })
        },
      }, `${label} (${String(count)})`)

      return h('div', { className: 'dsh-collab-auth' },
        h('style', null, AUTH_CSS),
        h('div', { className: 'dsh-collab-auth-head' },
          h('h2', { className: 'dsh-collab-auth-title' }, t('panel.title')),
          h('p', { className: 'dsh-collab-auth-desc' }, t('panel.description'))),
        h('div', { className: 'dsh-collab-auth-tabs-row' },
          h('div', { className: 'dsh-collab-auth-tabs', role: 'tablist' },
            tabButton('pairs', t('panel.pairsTab'), visiblePairs.length),
            tabButton('sessions', t('panel.sessionsTab'), sorted.length)),
          h('div', { className: 'dsh-collab-auth-tabs-actions' },
            h('button', {
              type: 'button',
              className: 'dsh-collab-auth-button',
              disabled: loading || busy,
              onClick: () => { void refresh() },
            }, t('panel.refresh')))),
        h('div', { className: 'dsh-collab-auth-body' },
          h('div', { className: 'dsh-collab-auth-content' },
            activeTab === 'pairs' ? pairCard : sessionCard)),
        error === null ? null : h('p', { className: 'dsh-collab-auth-error', role: 'alert' }, error),
        notice === null ? null : h('p', { className: 'dsh-collab-auth-notice', role: 'status' }, notice))
    }

    const REFUSED_CSS = [
      '.dsh-collab-refused{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0 2px;padding:10px 12px;border:0.5px solid var(--dsw-alias-state-error-primary);border-radius:10px;background:var(--dsw-alias-bg-layer-1);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-state-error-primary);font-size:13px;font-weight:600;line-height:20px}',
      '.dsh-collab-refused-text{flex:1 1 240px;min-width:0}',
      '.dsh-collab-refused-button{flex:none;height:28px;padding:0 10px;border:0.5px solid var(--dsw-alias-state-error-primary);border-radius:8px;background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-bg-base);font:inherit;font-size:12px;cursor:pointer}',
      '.dsh-collab-refused-button:hover{opacity:.9}',
    ].join('')

    function resultText(message) {
      const blocks = Array.isArray(message?.content) ? message.content : []
      return blocks
        .filter(block => block?.type === 'text' && typeof block.text === 'string')
        .map(block => block.text)
        .join('\n')
    }

    /** Accumulate one collab_send authorization refusal against its Turn. */
    const collabAuthRefusedDefinition = {
      kind: 'collab-auth-refused',
      match(event) {
        if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' }
        if (event.type === 'tool/call') return { id: String(event.data.turn), role: 'update' }
        if (event.type === 'tool/result') return { id: String(event.data.turn), role: 'update' }
        return null
      },
      start(_context, match) {
        if (match.event.type !== 'turn/start') throw new Error('collab-auth-refused start requires turn/start')
        return { turn: match.event.data.turn, calls: new Map(), message: null }
      },
      update(context, match) {
        if (context.state === undefined) return context.state
        if (match.event.type === 'tool/call') {
          const calls = new Map(context.state.calls)
          calls.set(String(match.event.data.callId), match.event.data.name)
          return { ...context.state, calls }
        }
        if (match.event.type !== 'tool/result') return context.state
        const callId = String(match.event.data.message.source.callId)
        if (context.state.calls.get(callId) !== 'collab_send') return context.state
        const text = resultText(match.event.data.message)
        if (!text.includes('未授权') && !text.includes('授权双方')) return context.state
        return { ...context.state, message: text }
      },
      buildLocationData(context, scope, previous) {
        if (scope !== 'turn' || context.state?.message == null) return null
        if (previous?.kind === 'turn'
          && previous.turn === context.state.turn
          && previous.key === 'collab-auth-refused'
          && previous.value.message === context.state.message) return previous
        return {
          kind: 'turn',
          turn: context.state.turn,
          key: 'collab-auth-refused',
          value: { message: context.state.message },
        }
      },
    }

    function CollabAuthRefusedTail(props) {
      const data = props.turn?.data?.get('collab-auth-refused')
      if (data === undefined) return null
      return h(React.Fragment, null,
        h('style', null, REFUSED_CSS),
        h('div', { className: 'dsh-collab-refused', role: 'status' },
          h('span', { className: 'dsh-collab-refused-text' }, `⚠️ ${data.message}`),
          h('button', {
            type: 'button',
            className: 'dsh-collab-refused-button',
            onClick: () => { props.openAuth() },
          }, props.t('auth.open'))))
    }

    const COPY_SESSION_CSS = [
      '.dsh-collab-copy-session{appearance:none;display:flex;flex:none;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;font:inherit;font-size:12px;line-height:1}',
      '.dsh-collab-copy-session:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '.dsh-collab-copy-session[data-copied="true"]{color:var(--dsw-alias-state-success-primary,var(--dsw-alias-brand-primary))}',
    ].join('')

    async function copySessionName(text) {
      const value = typeof text === 'string' ? text : ''
      try {
        await navigator.clipboard.writeText(value)
        return true
      } catch { /* fall through to the legacy copy path */ }
      try {
        const area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const copied = document.execCommand('copy')
        area.remove()
        return copied
      } catch {
        return false
      }
    }

    function CollabCopySessionAction(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const [state, setState] = React.useState('idle')
      const title = typeof props.displayTitle === 'string' ? props.displayTitle : ''
      const onClick = async (event) => {
        event.stopPropagation()
        const copied = await copySessionName(title)
        setState(copied ? 'done' : 'failed')
        window.setTimeout(() => setState('idle'), 1400)
      }
      return h('button', {
        type: 'button',
        className: 'dsh-collab-copy-session',
        'data-copied': state === 'done' ? 'true' : 'false',
        title: state === 'done' ? t('copy.done') : (state === 'failed' ? t('copy.failed') : t('copy.title')),
        'aria-label': t('copy.title'),
        onClick,
        onPointerDown: (event) => event.stopPropagation(),
      },
      IconCopyOutlineRegular === undefined ? '⧉' : h(IconCopyOutlineRegular, { size: 14 }))
    }

    function CollabCopySessionMenuItem(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const [, setMenuOpen] = props.useMenuOpenState()
      const copy = () => {
        setMenuOpen(false)
        void copySessionName(typeof props.displayTitle === 'string' ? props.displayTitle : '')
      }
      return typeof MenuItemButton === 'function'
        ? h(MenuItemButton, { onSelect: copy }, h('span', null, t('copy.title')))
        : h('button', {
            type: 'button',
            role: 'menuitem',
            className: 'dsh-collab-menu-item',
            onClick: copy,
          }, t('copy.title'))
    }

    function CollabCopySessionStyles() {
      return h('style', null, COPY_SESSION_CSS)
    }

    const SESSION_ID_CSS = [
      '.dsh-collab-session-id{display:flex;align-items:center;gap:4px;min-width:0;max-width:none;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-mono,monospace);font-size:10px;line-height:16px;white-space:nowrap;overflow:visible;text-overflow:clip}',
      '.dsh-collab-session-id-copy{display:flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;cursor:pointer;font:inherit}',
      '.dsh-collab-session-id-copy:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '.dsh-collab-session-id-copy[data-copied="true"]{color:var(--dsw-alias-state-success-primary,var(--dsw-alias-brand-primary))}',
    ].join('')

    function CollabSessionIdAction(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const sessionId = props.sessionId ?? props.session?.id ?? props.agent?.id
      const [copied, setCopied] = React.useState(false)
      const copy = React.useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        const ok = await copySessionName(sessionId)
        setCopied(ok)
        window.setTimeout(() => setCopied(false), 1400)
      }, [sessionId])
      if (typeof sessionId !== 'string' || sessionId.length === 0) return null
      return h(React.Fragment, null,
        h('style', null, SESSION_ID_CSS),
        h('code', { className: 'dsh-collab-session-id', title: sessionId }, sessionId),
        h('button', {
          type: 'button',
          className: 'dsh-collab-session-id-copy',
          'data-copied': copied ? 'true' : 'false',
          title: copied ? t('sessionId.copied') : t('sessionId.copy'),
          'aria-label': t('sessionId.copy'),
          onClick: (event) => { event.stopPropagation(); void copy() },
        }, IconCopyOutlineRegular === undefined ? '⧉' : h(IconCopyOutlineRegular, { size: 11 })))
    }

    function CollabRegistryAction(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const sessionId = props.sessionId ?? props.session?.id ?? props.agent?.id
      if (typeof sessionId !== 'string' || sessionId.length === 0) return null
      const sessions = typeof props.useSessions === 'function' ? props.useSessions(selectSnapshot) : undefined
      const summary = sessions?.byId?.[sessionId]
      const preset = sessionMeta(sessionId, sessions).preset
        ?? summary?.projectionValues?.agentPreset
        ?? props.session?.agentPreset
        ?? props.session?.header?.agentPreset
        ?? props.agent?.preset
      if (preset !== 'collab' && preset !== 'supervisor') return null
      return h('button', {
        type: 'button',
        title: t('registry.tab'),
        'aria-label': t('registry.tab'),
        style: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '2px 7px', border: '0.5px solid var(--dsw-alias-border-l1)', borderRadius: 6, background: 'transparent', color: 'var(--dsw-alias-label-secondary)', font: 'inherit', fontSize: 11, lineHeight: '16px', cursor: 'pointer' },
        onClick: event => { event.stopPropagation(); props.open(sessionId) },
      }, h(CollabRegistryIcon, { size: 11 }), t('registry.tab'))
    }

    const BASE_MAX = 16 * 1024
    const basePromptStore = {
      open: false,
      sessionId: null,
      sessionTitle: '',
      value: '',
      loading: false,
      saving: false,
      error: null,
      listeners: new Set(),
    }
    let executeBasePromptCommand = null

    const BASE_CSS = [
      '.dsh-collab-menu-item{display:flex;align-items:center;gap:8px;width:100%;padding:6px 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer}',
      '.dsh-collab-menu-item:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-base-overlay{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:rgba(0,0,0,.38);pointer-events:auto}',
      '.dsh-collab-base-dialog{display:flex;flex-direction:column;gap:12px;width:min(620px,100%);max-height:calc(100vh - 32px);overflow:auto;padding:20px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 18px 60px rgba(0,0,0,.28)}',
      '.dsh-collab-base-title{margin:0;font-size:16px;line-height:22px;font-weight:600}',
      '.dsh-collab-base-desc{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-collab-base-session{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
      '.dsh-collab-base-textarea{width:100%;min-height:180px;max-height:45vh;box-sizing:border-box;padding:10px 12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;resize:vertical;outline:none}',
      '.dsh-collab-base-textarea:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dsh-collab-base-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}',
      '.dsh-collab-base-button{height:30px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dsh-collab-base-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-base-button:disabled{opacity:.45;cursor:default}',
      '.dsh-collab-base-button[data-primary="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-base-button[data-primary="true"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));border-color:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-base-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:18px}',
      '.dsh-collab-base-loading{margin:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
    ].join('')

    function setBasePromptExecutor(executor) {
      executeBasePromptCommand = executor
    }

    function emitBasePrompt() {
      for (const listener of basePromptStore.listeners) listener()
    }

    function updateBasePromptState(patch) {
      Object.assign(basePromptStore, patch)
      emitBasePrompt()
    }

    function useBasePromptState() {
      const [state, setState] = React.useState(() => ({ ...basePromptStore }))
      React.useEffect(() => {
        const update = () => setState({ ...basePromptStore })
        basePromptStore.listeners.add(update)
        update()
        return () => { basePromptStore.listeners.delete(update) }
      }, [])
      return state
    }

    function encodeBasePrompt(text) {
      const bytes = new TextEncoder().encode(text)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary)
    }

    function parseBasePromptResult(result) {
      if (result === undefined || result.ok !== true) {
        const message = result?.error?.message ?? 'command failed'
        throw new Error(message)
      }
      const execution = result.value
      if (execution === undefined) throw new Error('command unavailable')
      if (execution.result?.kind === 'error') throw new Error(execution.result.text)
      const text = execution.result?.text
      if (typeof text !== 'string' || text.length === 0) throw new Error('empty command result')
      const data = JSON.parse(text)
      return typeof data.basePrompt === 'string' ? data.basePrompt : ''
    }

    function parseBasePromptCommand(line) {
      if (line === '/collab-base get') return { operation: 'baseGet' }
      const match = /^\/collab-base set(?: (.*))?$/u.exec(line)
      if (match === null) return null
      const encoded = match[1] ?? ''
      try {
        const binary = atob(encoded)
        const value = new TextDecoder().decode(Uint8Array.from(binary, character => character.charCodeAt(0)))
        return { operation: 'baseSet', value }
      } catch {
        return null
      }
    }

    const capabilityDetailStore = {
      open: false,
      sessionId: null,
      relationship: null,
      busy: false,
      error: null,
      listeners: new Set(),
    }
    let executeLinkCommand = null

    const CAP_DETAIL_CSS = [
      '.dsh-collab-cap-field{display:flex;flex-direction:column;gap:3px;min-width:0}',
      '.dsh-collab-cap-label{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;text-transform:uppercase;letter-spacing:.04em}',
      '.dsh-collab-cap-value{font-size:12px;line-height:18px;word-break:break-word}',
      '.dsh-collab-cap-desc{margin:0;padding:10px 12px;max-height:40vh;overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;font:inherit;font-size:12px;line-height:18px}',
      '.dsh-collab-cap-head{display:flex;align-items:flex-start;gap:8px}',
      '.dsh-collab-cap-head .dsh-collab-base-title{flex:1;min-width:0}',
      '.dsh-collab-cap-tools{display:flex;align-items:center;gap:8px}',
      '.dsh-collab-cap-search{flex:1;min-width:0;height:30px;padding:0 10px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}',
      '.dsh-collab-cap-search:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dsh-collab-cap-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px}',
      '.dsh-collab-cap-desc{max-height:40vh;overflow:auto}',
      '.dsh-collab-cap-desc[data-collapsed="true"]{max-height:112px;overflow:hidden;mask-image:linear-gradient(to bottom,black 68%,transparent)}',
      '.dsh-collab-cap-desc mark{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);border-radius:2px}',
    ].join('')

    function setLinkExecutor(executor) {
      executeLinkCommand = executor
    }

    function emitCapabilityDetail() {
      for (const listener of capabilityDetailStore.listeners) listener()
    }

    function updateCapabilityDetail(patch) {
      Object.assign(capabilityDetailStore, patch)
      emitCapabilityDetail()
    }

    function useCapabilityDetailState() {
      const [state, setState] = React.useState(() => ({ ...capabilityDetailStore }))
      React.useEffect(() => {
        const update = () => setState({ ...capabilityDetailStore })
        capabilityDetailStore.listeners.add(update)
        update()
        return () => { capabilityDetailStore.listeners.delete(update) }
      }, [])
      return state
    }

    function openCapabilityDetail(sessionId, relationship) {
      updateCapabilityDetail({
        open: true,
        sessionId,
        relationship,
        busy: false,
        error: null,
      })
    }

    function closeCapabilityDetail() {
      updateCapabilityDetail({
        open: false,
        sessionId: null,
        relationship: null,
        busy: false,
        error: null,
      })
    }

    function useDialogFocus(dialogRef, open, close, blocked) {
      React.useEffect(() => {
        if (!open) return undefined
        const previous = document.activeElement
        const dialog = dialogRef.current
        const focusable = () => dialog === null ? []
          : [...dialog.querySelectorAll('button, textarea, input, select, a[href], [tabindex]:not([tabindex="-1"])')]
        const first = focusable()[0]
        if (first !== undefined) first.focus()
        else dialog?.focus?.()
        const onKey = (event) => {
          if (event.key === 'Escape') {
            if (blocked) return
            event.preventDefault()
            close()
            return
          }
          if (event.key !== 'Tab') return
          const items = focusable()
          if (items.length === 0) {
            event.preventDefault()
            dialog?.focus?.()
            return
          }
          const current = document.activeElement
          const index = items.indexOf(current)
          const next = event.shiftKey
            ? (index <= 0 ? items[items.length - 1] : items[index - 1])
            : (index < 0 || index === items.length - 1 ? items[0] : items[index + 1])
          event.preventDefault()
          next.focus()
        }
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('keydown', onKey)
          if (previous !== null && typeof previous.focus === 'function') previous.focus()
        }
      }, [open, blocked, close])
    }

    function CollabCapabilityDetailOverlay(props) {
      const state = useCapabilityDetailState()
      const dialogRef = React.useRef(null)
      React.useEffect(() => {
        if (!state.open) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape' && !state.busy) closeCapabilityDetail()
        }
        document.addEventListener('keydown', onKey)
        return () => { document.removeEventListener('keydown', onKey) }
      }, [state.open, state.busy])
      const [query, setQuery] = React.useState('')
      const [expanded, setExpanded] = React.useState(false)
      React.useEffect(() => {
        if (!state.open) return
        const description = state.relationship?.capability?.description ?? ''
        setQuery('')
        setExpanded(description.length <= 320)
      }, [state.open, state.relationship?.worker])
      if (!state.open || state.relationship === null) return null
      const relationship = state.relationship
      const capability = relationship.capability
      const pinned = capability?.source === 'override'
      const rawDescription = capability?.description ?? ''
      const queryText = query.trim()
      const lowerDescription = rawDescription.toLocaleLowerCase()
      const lowerQuery = queryText.toLocaleLowerCase()
      const segments = []
      let matchCount = 0
      if (lowerQuery.length > 0 && rawDescription.length > 0) {
        let cursor = 0
        while (matchCount < 500) {
          const index = lowerDescription.indexOf(lowerQuery, cursor)
          if (index < 0) break
          if (index > cursor) segments.push(rawDescription.slice(cursor, index))
          segments.push(h('mark', { key: `m-${String(matchCount)}` }, rawDescription.slice(index, index + queryText.length)))
          matchCount += 1
          cursor = index + queryText.length
        }
        if (cursor < rawDescription.length) segments.push(rawDescription.slice(cursor))
      }
      const canCollapse = false
      const collapsed = canCollapse && !expanded && queryText.length === 0
      const descriptionBody = queryText.length === 0
        ? rawDescription
        : (matchCount === 0 ? props.t('board.searchEmpty') : h(React.Fragment, null, ...segments))
      const detailField = (label, value) => h('div', { className: 'dsh-collab-cap-field' },
        h('span', { className: 'dsh-collab-cap-label' }, label),
        value)
      const applyMode = async (action) => {
        updateCapabilityDetail({ busy: true, error: null })
        try {
          if (executeLinkCommand === null) throw new Error('command executor is not ready')
          const result = await executeLinkCommand(state.sessionId, `/collab-link ${action} ${relationship.worker}`)
          if (result === undefined || result.ok !== true) throw new Error(result?.error?.message ?? 'command failed')
          if (result.value?.result?.kind === 'error') throw new Error(result.value.result.text)
          closeCapabilityDetail()
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('dsh-collab-board-refresh', { detail: { action, worker: relationship.worker } }))
          }
        } catch (error) {
          updateCapabilityDetail({ busy: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
      return h(React.Fragment, null,
        h('style', null, BASE_CSS + CAP_DETAIL_CSS),
        h('div', {
          className: 'dsh-collab-base-overlay',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !state.busy) closeCapabilityDetail()
          },
        },
        h('div', {
          ref: dialogRef,
          tabIndex: -1,
          className: 'dsh-collab-base-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dsh-collab-cap-title',
        },
        h('div', { className: 'dsh-collab-cap-head' },
          h('h2', { id: 'dsh-collab-cap-title', className: 'dsh-collab-base-title' },
            capability?.name ?? shortId(relationship.worker))),
        detailField(props.t('board.workerId'), h('code', { className: 'dsh-collab-cap-value' }, relationship.worker)),
        detailField(props.t('board.source'), h('span', { className: 'dsh-collab-cap-value' },
          pinned ? props.t('board.sourceOverride') : props.t('board.sourceLive'),
          capability?.changed === true
            ? h('span', { className: 'dsh-collab-board-status', 'data-warn': 'true', style: { marginLeft: 6 } }, props.t('board.changed'))
            : null)),
        detailField(props.t('board.version'), h('code', { className: 'dsh-collab-cap-value' }, capability?.version ?? '-')),

        detailField(props.t('board.description'),
          h(React.Fragment, null,
            rawDescription.length === 0
              ? h('p', { className: 'dsh-collab-cap-desc' }, props.t('board.noDescription'))
              : h(React.Fragment, null,
                  h('div', { className: 'dsh-collab-cap-tools' },
                    h('input', {
                      className: 'dsh-collab-cap-search',
                      type: 'search',
                      value: query,
                      placeholder: props.t('board.search'),
                      onChange: (event) => setQuery(event.target.value),
                    }),
                    queryText.length === 0
                      ? null
                      : h('span', { className: 'dsh-collab-cap-count' }, `${String(matchCount)}`),
                    canCollapse && queryText.length === 0
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-collab-base-button',
                          onClick: () => setExpanded(value => !value),
                        }, expanded ? props.t('board.collapse') : props.t('board.expand'))
                      : null),
                  h('pre', { className: 'dsh-collab-cap-desc', 'data-collapsed': collapsed ? 'true' : 'false' }, descriptionBody)))),
        state.error === null
          ? null
          : h('p', { className: 'dsh-collab-base-error', role: 'alert' }, state.error),
        h('div', { className: 'dsh-collab-base-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-collab-base-button',
            disabled: state.busy || pinned,
            onClick: () => { void applyMode('pin') },
          }, props.t('board.pin')),
          h('button', {
            type: 'button',
            className: 'dsh-collab-base-button',
            'data-primary': 'true',
            disabled: state.busy || !pinned,
            onClick: () => { void applyMode('live') },
          }, props.t('board.useLive')),
          h('button', {
            type: 'button',
            className: 'dsh-collab-base-button',
            disabled: state.busy,
            onClick: closeCapabilityDetail,
          }, props.t('board.close'))))))
    }

    async function loadBasePrompt(sessionId) {
      if (executeBasePromptCommand === null) throw new Error('command executor is not ready')
      const result = await executeBasePromptCommand(sessionId, '/collab-base get')
      return parseBasePromptResult(result)
    }

    async function openBasePromptEditor(sessionId, sessionTitle) {
      updateBasePromptState({
        open: true,
        sessionId,
        sessionTitle: typeof sessionTitle === 'string' ? sessionTitle : '',
        value: '',
        loading: true,
        saving: false,
        error: null,
      })
      try {
        const value = await loadBasePrompt(sessionId)
        if (basePromptStore.open && basePromptStore.sessionId === sessionId) {
          updateBasePromptState({ value, loading: false })
        }
      } catch (error) {
        if (basePromptStore.open && basePromptStore.sessionId === sessionId) {
          updateBasePromptState({ loading: false, error: error instanceof Error ? error.message : String(error) })
        }
      }
    }

    function closeBasePromptEditor() {
      updateBasePromptState({ open: false, sessionId: null, sessionTitle: '', value: '', loading: false, saving: false, error: null })
    }

    async function writeBasePrompt(sessionId, value) {
      if (executeBasePromptCommand === null) throw new Error('command executor is not ready')
      const encoded = encodeBasePrompt(value)
      const result = await executeBasePromptCommand(sessionId, `/collab-base set ${encoded}`)
      return parseBasePromptResult(result)
    }

    async function saveBasePromptEditor() {
      const sessionId = basePromptStore.sessionId
      if (sessionId === null) return
      updateBasePromptState({ saving: true, error: null })
      try {
        await writeBasePrompt(sessionId, basePromptStore.value)
        if (basePromptStore.open && basePromptStore.sessionId === sessionId) {
          updateBasePromptState({ open: false, saving: false, sessionId: null, sessionTitle: '', value: '' })
        }
      } catch (error) {
        updateBasePromptState({
          saving: false,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    function CollabBasePromptEditor(props) {
      const state = useBasePromptState()
      const dialogRef = React.useRef(null)
      useDialogFocus(dialogRef, state.open, closeBasePromptEditor, state.saving)
      if (!state.open) return null
      return h(React.Fragment, null,
        h('style', null, BASE_CSS),
        h('div', {
          className: 'dsh-collab-base-overlay',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !state.saving) closeBasePromptEditor()
          },
        },
        h('div', {
          ref: dialogRef,
          tabIndex: -1,
          className: 'dsh-collab-base-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dsh-collab-base-title',
          'aria-describedby': 'dsh-collab-base-desc',
        },
        h('h2', { id: 'dsh-collab-base-title', className: 'dsh-collab-base-title' }, props.t('base.title')),
        state.sessionTitle.length === 0
          ? null
          : h('p', { className: 'dsh-collab-base-session' }, `${props.t('base.session')}: ${state.sessionTitle}`),
        h('p', { id: 'dsh-collab-base-desc', className: 'dsh-collab-base-desc' }, props.t('base.description')),
        state.loading
          ? h('p', { className: 'dsh-collab-base-loading' }, props.t('base.loading'))
          : h('textarea', {
              className: 'dsh-collab-base-textarea',
              value: state.value,
              maxLength: BASE_MAX,
              rows: 9,
              autoFocus: true,
              placeholder: props.t('base.placeholder'),
              onChange: (event) => { updateBasePromptState({ value: event.target.value }) },
            }),
        state.error === null
          ? null
          : h('p', { className: 'dsh-collab-base-error', role: 'alert' },
              `${props.t('base.error')}: ${state.error}`),
        h('div', { className: 'dsh-collab-base-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-collab-base-button',
            onClick: closeBasePromptEditor,
          }, props.t('base.cancel')),
          h('button', {
            type: 'button',
            className: 'dsh-collab-base-button',
            'data-primary': 'true',
            disabled: state.loading || state.saving,
            onClick: () => { void saveBasePromptEditor() },
          }, state.saving ? props.t('base.saving') : props.t('base.save'))))))
    }

    function CollabBasePromptMenuItem(props) {
      const sessions = props.useSessions(selectSnapshot)
      const summary = sessions.byId[props.sessionId]
      const [, setMenuOpen] = props.useMenuOpenState()
      if (!isCollabSummary(summary, sessions)) return null
      const select = () => {
        setMenuOpen(false)
        void openBasePromptEditor(props.sessionId, props.displayTitle || summary?.displayTitle || props.sessionId)
      }
      return typeof MenuItemButton === 'function'
        ? h(MenuItemButton, { onSelect: select }, h('span', null, props.t('base.menu')))
        : h('button', {
            type: 'button',
            role: 'menuitem',
            className: 'dsh-collab-menu-item',
            onClick: select,
          }, props.t('base.menu'))
    }


    function CollabRegistryTabTitle(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      return h('span', { className: 'dsh-collab-board-tab-title', style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
        h(CollabRegistryIcon, { size: 12 }), t('registry.tab'))
    }

    function CollabRegistryPanel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : undefined
      const sessionState = typeof props.useSessions === 'function' ? props.useSessions(selectSnapshot) : undefined
      React.useSyncExternalStore(collabDirectoryStore.subscribe, collabDirectoryStore.getVersion)
      const titleOf = id => sessionTitle(id, sessionState)
      const presetOf = id => sessionPreset(id, sessions)
      const displayTitle = id => {
        if (typeof id !== 'string' || id.length === 0) return '-'
        const title = titleOf(id)
        return title === shortId(id) ? id : title
      }
      const [remote, setRemote] = React.useState(false)
      const [remoteMode, setRemoteMode] = React.useState(null)
      const [registryInfo, setRegistryInfo] = React.useState(null)
      const [tab, setTab] = React.useState('sessions')
      const [sessions, setSessions] = React.useState([])
      const [tasks, setTasks] = React.useState([])
      const [metrics, setMetrics] = React.useState({ attempts: 0, results: 0, misses: 0, errors: 0 })
      const [sla, setSla] = React.useState({ total: 0, completed: 0, failed: 0, cancelled: 0, successRate: 0, windowMs: 7 * 24 * 60 * 60 * 1000 })
      const [slaWindow, setSlaWindow] = React.useState(7 * 24 * 60 * 60 * 1000)
      const [total, setTotal] = React.useState(0)
      const [status, setStatus] = React.useState('')
      const [sessionFilter, setSessionFilter] = React.useState('')
      const [offset, setOffset] = React.useState(0)
      const [error, setError] = React.useState(null)
      const [loading, setLoading] = React.useState(false)
      const limit = 20

      const invoke = async (args) => {
        let value = await props.panel(sessionId, 'registry', args)
        for (let step = 0; step < 4; step += 1) {
          if (typeof value === 'string') { value = JSON.parse(value); continue }
          if (value !== null && typeof value === 'object' && value.ok === false) {
            throw new Error(value.error?.message ?? 'operation failed')
          }
          if (value !== null && typeof value === 'object' && 'value' in value && value.value !== undefined) {
            value = value.value
            continue
          }
          break
        }
        return value
      }

      const load = async (options = {}) => {
        if (sessionId === undefined) return
        const nextStatus = options.status ?? status
        const nextSession = options.sessionId ?? sessionFilter
        const nextWindow = options.windowMs ?? slaWindow
        const nextOffset = options.offset ?? offset
        setLoading(true)
        setError(null)
        try {
          const value = await invoke({ status: nextStatus || undefined, sessionId: nextSession || undefined, offset: nextOffset, limit, windowMs: nextWindow })
          try { console.info('[collab-registry] response', { remote: value?.remote, mode: value?.mode, sessions: Array.isArray(value?.sessions) ? value.sessions.length : undefined }) } catch { /* diagnostic only */ }
          setRemote(value.remote === true)
          setRemoteMode(typeof value.mode === 'string' ? value.mode : null)
          setRegistryInfo(value.registry ?? null)
          setSessions(value.sessions ?? [])
          setTasks(value.tasks ?? [])
          setMetrics(value.metrics ?? { attempts: 0, results: 0, misses: 0, errors: 0 })
          setSla(value.sla ?? { total: 0, completed: 0, failed: 0, cancelled: 0, successRate: 0, windowMs: nextWindow })
          setSlaWindow(value.sla?.windowMs ?? nextWindow)
          setTotal(value.total ?? value.tasks?.length ?? 0)
          setStatus(nextStatus)
          setSessionFilter(nextSession)
          setOffset(nextOffset)
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => { void load({ offset: 0 }) }, [sessionId])
      React.useEffect(() => {
        if (typeof props.loadDirectory !== 'function') return
        void Promise.resolve(props.loadDirectory()).then(snapshot => {
          if (snapshot !== undefined && snapshot !== null && snapshot.ok !== false) {
            const value = snapshot.ok === true && snapshot.value !== undefined ? snapshot.value : snapshot
            collabDirectoryStore.applySnapshot(value.sessions, value.ready === true)
          }
        }).catch(() => {})
      }, [sessionId])

      if (sessionId === undefined) return null
      const sessionRows = sessions.length === 0
        ? h('p', { className: 'dsh-collab-board-muted' }, t('registry.empty'))
        : sessions.map(session => h('div', { key: session.sessionId, className: 'dsh-collab-board-row dsh-collab-registry-session-row' },
            h('span', { className: 'dsh-collab-board-row-main' }, displayTitle(session.sessionId)),
            h('code', { className: 'dsh-collab-board-id' }, session.sessionId.slice(-8)),
            h('span', { className: 'dsh-collab-board-status' }, presetOf(session.sessionId) ?? session.card?.extensions?.preset ?? '-'),
            h('span', { className: 'dsh-collab-board-status' }, session.namespace ?? '-'),
            h('span', { className: 'dsh-collab-board-muted' }, new Date(session.lastHeartbeat).toLocaleTimeString())))
      const taskRows = tasks.length === 0
        ? h('p', { className: 'dsh-collab-board-muted' }, '-')
        : tasks.map(task => h('div', { key: task.taskId, className: 'dsh-collab-board-row dsh-collab-registry-task-row' },
            h('span', { className: 'dsh-collab-board-row-main' }, task.taskId),
            h('span', { className: 'dsh-collab-board-id' }, displayTitle(task.sessionId)),
            h('span', { className: 'dsh-collab-board-status' }, task.sessionId === undefined ? '-' : (presetOf(task.sessionId) ?? '-')),
            h('span', { className: 'dsh-collab-board-status' }, task.direction ?? '-'),
            h('span', { className: 'dsh-collab-board-status' }, task.status ?? '-')))
      return h('div', { className: 'dsh-collab-board dsh-collab-registry' },
        h('style', null, BOARD_CSS),
        h('div', { className: 'dsh-collab-registry-title-row' },
          h('h2', { className: 'dsh-collab-board-title' }, t('registry.title')),
          h('button', { type: 'button', className: 'dsh-collab-board-button', disabled: loading, onClick: () => { void load({ offset }) } }, t('registry.refresh'))),
        error === null ? null : h('p', { className: 'dsh-collab-board-error', role: 'alert' }, error),
        remote ? h('div', { className: 'dsh-collab-registry-summary' },
          h('div', { className: 'dsh-collab-registry-summary-line' },
            h('p', { className: 'dsh-collab-board-muted dsh-collab-registry-metrics' },
              t('registry.metrics')
                .replace('{attempts}', String(metrics.attempts))
                .replace('{results}', String(metrics.results))
                .replace('{misses}', String(metrics.misses))
                .replace('{errors}', String(metrics.errors))),
            h('label', { className: 'dsh-collab-registry-window' },
              h('span', null, t('registry.window')),
              h('select', {
                className: 'dsh-collab-board-select',
                value: String(slaWindow),
                onChange: event => { const value = Number(event.target.value); setSlaWindow(value); void load({ windowMs: value, offset: 0 }) },
              },
                h('option', { value: String(60 * 60 * 1000) }, t('registry.window1h')),
                h('option', { value: String(24 * 60 * 60 * 1000) }, t('registry.window24h')),
                h('option', { value: String(7 * 24 * 60 * 60 * 1000) }, t('registry.window7d'))))),
          h('p', { className: 'dsh-collab-board-muted dsh-collab-registry-sla' },
            t('registry.sla')
              .replace('{completed}', String(sla.completed))
              .replace('{failed}', String(sla.failed))
              .replace('{cancelled}', String(sla.cancelled))
              .replace('{rate}', String(sla.successRate))
              .replace('{p50}', String(sla.p50))
              .replace('{p95}', String(sla.p95)))) : null,
        remote || error !== null ? null : h('p', { className: 'dsh-collab-board-muted' },
          t('registry.off') + (remoteMode === null ? '' : ` (mode=${remoteMode})`)),
        remote ? h('div', { className: 'dsh-collab-registry-tabs', role: 'tablist' },
          ...[['sessions', 'registry.tabSessions'], ['tasks', 'registry.tabTasks'], ['connection', 'registry.tabConnection']].map(([key, label]) =>
            h('button', {
              key,
              type: 'button',
              role: 'tab',
              className: 'dsh-collab-registry-tab',
              'data-active': tab === key ? 'true' : 'false',
              onClick: () => setTab(key),
            }, t(label)))) : null,
        remote && tab === 'sessions' ? h('section', { className: 'dsh-collab-board-section' },
          h('h3', { className: 'dsh-collab-board-section-title' }, t('registry.sessions')),
          sessionRows) : null,
        remote && tab === 'connection' ? h('section', { className: 'dsh-collab-board-section' },
          h('h3', { className: 'dsh-collab-board-section-title' }, t('registry.connection')),
          h('div', { className: 'dsh-collab-registry-info' },
            ...[
              ['registry.mode', registryInfo?.mode ?? remoteMode ?? '-'],
              ['registry.registryUrl', registryInfo?.url ?? '-'],
              ['registry.namespace', registryInfo?.namespace ?? '-'],
              ['registry.dataUrl', registryInfo?.dataUrl ?? '-'],
            ].map(([label, value]) => h('div', { key: label, className: 'dsh-collab-registry-info-row' },
              h('span', { className: 'dsh-collab-board-muted' }, t(label)),
              h('code', null, String(value))))),
          registryInfo?.url ? h('a', {
            className: 'dsh-collab-board-button',
            href: `${String(registryInfo.url).replace(/\/+$/u, '')}/admin`,
            target: '_blank',
            rel: 'noreferrer noopener',
          }, t('registry.adminOpen')) : null) : null,
        remote && tab === 'tasks' ? h('section', { className: 'dsh-collab-board-section' },
          h('h3', { className: 'dsh-collab-board-section-title' }, t('registry.tasks')),
          h('div', { className: 'dsh-collab-registry-toolbar' },
            h('div', { className: 'dsh-collab-registry-filters' },
              h('select', {
                className: 'dsh-collab-board-select dsh-collab-registry-filter',
                value: sessionFilter,
                'aria-label': t('registry.allSessions'),
                onChange: event => { const value = event.target.value; setSessionFilter(value); void load({ sessionId: value, offset: 0 }) },
              },
                h('option', { value: '' }, t('registry.allSessions')),
                ...sessions.map(session => h('option', { key: session.sessionId, value: session.sessionId },
                  `${displayTitle(session.sessionId)} · ${presetOf(session.sessionId) ?? session.card?.extensions?.preset ?? ''}`))),
              h('select', {
                className: 'dsh-collab-board-select dsh-collab-registry-filter',
                value: status,
                'aria-label': t('registry.all'),
                onChange: event => { const value = event.target.value; setStatus(value); void load({ status: value, offset: 0 }) },
              },
                h('option', { value: '' }, t('registry.all')),
                ...['dispatched', 'queued', 'delivered', 'completed', 'failed', 'rejected'].map(value => h('option', { key: value, value }, value)))),
            h('div', { className: 'dsh-collab-registry-pagination' },
              h('span', { className: 'dsh-collab-board-muted' }, `${total === 0 ? 0 : offset + 1}-${Math.min(offset + limit, total)} / ${total}`),
              h('button', { type: 'button', className: 'dsh-collab-board-button', disabled: offset === 0, onClick: () => { void load({ offset: Math.max(0, offset - limit) }) } }, t('registry.prev')),
              h('button', { type: 'button', className: 'dsh-collab-board-button', disabled: offset + limit >= total, onClick: () => { void load({ offset: offset + limit }) } }, t('registry.next')))),
          taskRows) : null)
    }

    const BOARD_CSS = [
      '.dsh-collab-board{display:flex;flex-direction:column;gap:12px;height:100%;min-height:0;overflow-y:auto;padding:12px;box-sizing:border-box;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px}',
      '.dsh-collab-board-head{display:flex;align-items:center;justify-content:flex-start;gap:10px}',
      '.dsh-collab-board-title{margin:0;font-size:14px;line-height:20px;font-weight:600}',
      '.dsh-collab-board-section{display:flex;flex-direction:column;gap:6px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:10px}',
      '.dsh-collab-board-section-title{margin:0;font-size:12px;font-weight:600}',
      '.dsh-collab-board-muted{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;margin:0}',
      '.dsh-collab-board-row{display:flex;align-items:center;gap:6px;padding:5px 6px;border-radius:6px;min-width:0}',
      '.dsh-collab-task-modal-backdrop{position:fixed;inset:0;z-index:1200;background:rgba(0,0,0,.32);display:flex;align-items:center;justify-content:center;padding:24px}',
      '.dsh-collab-task-modal{width:min(760px,100%);max-height:80vh;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:18px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:14px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 20px 60px rgba(0,0,0,.24)}',
      '.dsh-collab-offer-wrap{position:relative;display:inline-flex;flex:none}',
      '.dsh-collab-offer-caret{margin-left:4px;font-size:9px;line-height:1}',
      '.dsh-collab-offer-menu{position:absolute;right:0;top:calc(100% + 4px);z-index:30;width:200px;padding:4px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 12px 32px rgba(0,0,0,.18)}',
      '.dsh-collab-offer-item{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;padding:7px 9px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}',
      '.dsh-collab-offer-item:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-offer-item-title{font-size:12px;font-weight:600;line-height:16px}',
      '.dsh-collab-offer-item-desc{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:15px}',
      '.dsh-collab-board-offer-role{width:20px;height:26px;margin-left:-1px;padding:0;border:0.5px solid var(--dsw-alias-border-l2);border-radius:0 6px 6px 0;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;cursor:pointer;appearance:none;text-align:center}',
      '.dsh-collab-board-offer .dsh-collab-board-button{border-radius:6px 0 0 6px}',
      '.dsh-collab-board-row:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-board-row[data-selected="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));outline:0.5px solid var(--dsw-alias-border-l2);outline-offset:-0.5px}',
      '.dsh-collab-board-row[data-clickable="true"]{cursor:pointer}',
      '.dsh-collab-board-locate{flex:none;color:var(--dsw-alias-label-tertiary);font-size:11px}',
      '[data-collab-focus="true"]{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:3px;border-radius:8px;transition:outline-color .2s ease}',
      '.dsh-collab-board-row-main{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-board-id{flex:none;color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-mono,monospace);font-size:10px}',
      '.dsh-collab-board-status{flex:none;padding:0 6px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px}',
      '.dsh-collab-board-status[data-warn="true"]{color:var(--dsw-alias-state-warning-primary,var(--dsw-alias-brand-primary));border-color:currentColor}',
      '.dsh-collab-board-button{flex:none;height:24px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}',
      '.dsh-collab-board-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}',
      '.dsh-collab-board-button:disabled{opacity:.45;cursor:default}',
      '.dsh-collab-board-button[data-primary="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-board-button[data-primary="true"]:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));border-color:var(--dsw-alias-button-primary-hover,var(--dsw-alias-brand-primary));color:var(--dsw-alias-bg-base)}',
      '.dsh-collab-board-input,.dsh-collab-board-select,.dsh-collab-board-textarea{width:100%;box-sizing:border-box;padding:6px 8px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;outline:none}',
      '.dsh-collab-board-textarea{min-height:48px;resize:vertical}',
      '.dsh-collab-board-form{display:flex;flex-direction:column;gap:6px}',
      '.dsh-collab-board-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap}',
      '.dsh-collab-board-actions[data-align="start"]{justify-content:flex-start}',
      '.dsh-collab-board-input{flex:0 1 220px;min-width:120px;height:28px;padding:0 10px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:26px;outline:none}',
      '.dsh-collab-board-input:focus{border-color:var(--dsw-alias-brand-primary)}',
      '.dsh-collab-data-select{flex:0 0 180px;max-width:180px;width:180px}',
      '.dsh-collab-board-tree{display:flex;flex-direction:column;gap:2px;padding:4px 0;font-size:11px;line-height:18px}',
      '.dsh-collab-board-tree-dir{color:var(--dsw-alias-label-secondary);padding-left:4px}',
      '.dsh-collab-board-tree-file{text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:18px;padding:0 4px;border-radius:4px;cursor:pointer}',
      '.dsh-collab-board-tree-file:hover:enabled{background:var(--dsw-alias-bg-layer-2)}',
      '.dsh-collab-board-tree-file:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.dsh-collab-board-open{appearance:none;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:20px;padding:2px 6px;cursor:pointer}',
      '.dsh-collab-board-open:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '.dsh-collab-board-error{margin:0;color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px}',
      '.dsh-collab-board-notice{margin:0;padding:6px 8px;border:0.5px solid var(--dsw-alias-state-success-primary,var(--dsw-alias-border-l2));border-radius:6px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-state-success-primary,var(--dsw-alias-label-primary));font-size:11px;line-height:16px}',
      '.dsh-collab-registry{--registry-grid:minmax(0,1fr) 78px 64px 68px 68px;gap:10px}',
      '.dsh-collab-registry-title-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:2px 2px 0}',
      '.dsh-collab-registry-summary{display:flex;flex-direction:column;gap:7px;padding:10px 12px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
      '.dsh-collab-registry-summary-line{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
      '.dsh-collab-registry-metrics{flex:1 1 180px;min-width:0}',
      '.dsh-collab-registry-sla{margin:0;line-height:18px}',
      '.dsh-collab-registry-window{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:11px}',
      '.dsh-collab-registry-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:2px}',
      '.dsh-collab-registry-filters{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1 1 200px}',
      '.dsh-collab-registry-filter{max-width:170px;min-width:0}',
      '.dsh-collab-registry-pagination{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;margin-left:auto}',
      '.dsh-collab-registry-session-row{display:grid;grid-template-columns:var(--registry-grid);align-items:center;gap:8px}',
      '.dsh-collab-registry-session-row>.dsh-collab-board-row-main{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-registry-session-row>.dsh-collab-board-id{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.dsh-collab-registry-task-row{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) 64px 68px 68px;align-items:center;gap:8px}',
      '.dsh-collab-registry-task-row>.dsh-collab-board-row-main,.dsh-collab-registry-task-row>.dsh-collab-board-id{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '@media (max-width:620px){.dsh-collab-registry{--registry-grid:minmax(0,1fr) 64px 58px 62px}.dsh-collab-registry-session-row>.dsh-collab-board-status:nth-of-type(3),.dsh-collab-registry-task-row>*:nth-child(4){display:none}.dsh-collab-registry-task-row{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) 58px 62px}}',
      '.dsh-collab-registry-tabs{display:flex;align-items:center;gap:4px;padding:2px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);align-self:flex-start}',
      '.dsh-collab-registry-tab{height:26px;padding:0 12px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}',
      '.dsh-collab-registry-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 0.5px var(--dsw-alias-border-l2)}',
      '.dsh-collab-registry-info{display:flex;flex-direction:column;gap:7px;padding:4px 2px}',
      '.dsh-collab-registry-info-row{display:grid;grid-template-columns:120px minmax(0,1fr);gap:10px;align-items:baseline}',
      '.dsh-collab-registry-info-row code{min-width:0;overflow-wrap:anywhere;font-size:11px}',
      '.dsh-collab-registry-info>a{align-self:flex-start;display:inline-flex;align-items:center;height:26px;padding:0 10px;margin-top:6px;text-decoration:none}',
      '.dsh-collab-data-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px}',
      '.dsh-collab-data-count{min-width:18px;height:18px;padding:0 5px;box-sizing:border-box;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:18px;text-align:center}',
      '.dsh-collab-data-create{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.dsh-collab-data-create .dsh-collab-data-control{flex:1 1 170px}',
      '.dsh-collab-data-list{display:flex;flex-direction:column;gap:6px;min-width:0}',
      '.dsh-collab-data-card{display:flex;flex-direction:column;gap:6px;padding:9px 10px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2);min-width:0}',
      '.dsh-collab-data-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;min-width:0}',
      '.dsh-collab-data-card-title{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
      '.dsh-collab-data-name{min-width:0;font-size:12px;font-weight:600;line-height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-data-id{min-width:0;max-width:100%;padding:1px 4px;border-radius:4px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-tertiary);font-family:var(--dsh-font-mono,monospace);font-size:10px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-data-card-meta{display:flex;flex-wrap:wrap;gap:4px;min-width:0}',
      '.dsh-collab-data-badge{display:inline-flex;align-items:center;min-height:16px;padding:0 6px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l2);border-radius:999px;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px;white-space:nowrap}',
      '.dsh-collab-data-settings{border:0.5px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1)}',
      '.dsh-collab-data-settings-summary{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;cursor:pointer;list-style:none}',
      '.dsh-collab-data-settings-summary::-webkit-details-marker{display:none}',
      '.dsh-collab-data-settings-body{display:flex;flex-direction:column;gap:9px;padding:9px 10px 10px;border-top:0.5px solid var(--dsw-alias-border-l1);min-width:0}',
      '.dsh-collab-data-field{display:flex;flex-direction:column;gap:5px;min-width:0}',
      '.dsh-collab-data-label{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}',
      '.dsh-collab-data-inline{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
      '.dsh-collab-data-control{flex:0 1 auto;width:100%;min-width:0;max-width:100%;height:28px}',
      '.dsh-collab-board-select.dsh-collab-data-control{height:30px;padding:0 8px}',
      '.dsh-collab-data-inline>.dsh-collab-data-control,.dsh-collab-data-create>.dsh-collab-data-control,.dsh-collab-data-toolbar>.dsh-collab-data-control{flex:1 1 150px;width:auto}',
      '.dsh-collab-data-prefix{flex:0 0 auto;width:calc(10ch + 24px);min-width:96px;max-width:120px}',
      '.dsh-collab-data-chevron{color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px;transition:transform .15s ease}',
      '.dsh-collab-data-settings[open] .dsh-collab-data-chevron{transform:rotate(180deg)}',
      '.dsh-collab-data-tags{display:flex;flex-wrap:wrap;gap:4px;min-width:0}',
      '.dsh-collab-data-tag{display:inline-flex;align-items:center;gap:3px;max-width:100%;padding:2px 4px 2px 7px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-2);font-size:10px;line-height:16px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-data-tag .dsh-collab-board-button{height:18px;padding:0 4px;font-size:10px;border-radius:4px}',
      '.dsh-collab-data-tabs{display:flex;align-items:center;gap:4px;align-self:flex-start;flex-wrap:wrap;padding:3px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-2)}',
      '.dsh-collab-data-tab{height:26px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer}',
      '.dsh-collab-data-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:0 0 0 0.5px var(--dsw-alias-border-l2)}',
      '.dsh-collab-data-pane{display:flex;flex-direction:column;gap:9px;min-width:0}',
      '.dsh-collab-data-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}',
      '.dsh-collab-data-tree{display:flex;flex-direction:column;gap:2px;min-width:0;padding:4px 0;font-size:11px;line-height:18px}',
      '.dsh-collab-data-tree-dir{color:var(--dsw-alias-label-secondary);padding-left:4px}',
      '.dsh-collab-data-tree-file{text-align:left;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:18px;padding:0 4px;border-radius:4px;cursor:pointer;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsh-collab-data-tree-file:hover:enabled{background:var(--dsw-alias-bg-layer-2)}',
      '.dsh-collab-data-tree-file:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}',
      '.dsh-collab-data-preview-wrap{display:flex;flex-direction:column;gap:4px;min-width:0}',
      '.dsh-collab-data-preview{margin:0;padding:8px;max-height:280px;overflow:auto;border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);font-family:var(--dsh-font-mono,monospace);font-size:11px;line-height:17px;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.dsh-collab-data-manifest{display:flex;flex-direction:column;gap:4px;padding:7px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);min-width:0}',
      '.dsh-collab-data-file-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}',
      '.dsh-collab-data-file-path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-family:var(--dsh-font-mono,monospace);font-size:10px}',
      '.dsh-collab-data-round{display:flex;flex-direction:column;gap:3px;padding:8px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);min-width:0}',
      '.dsh-collab-data-round-head{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
      '.dsh-collab-data-round-id{font-family:var(--dsh-font-mono,monospace);font-size:11px}',
      '.dsh-collab-data-compare-toolbar{padding-top:8px;border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.dsh-collab-data-compare{display:flex;flex-direction:column;gap:3px;padding:7px;border:0.5px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);min-width:0}',
      '.dsh-collab-data-quality{min-height:86px;resize:vertical}',
      '.dsh-collab-data-verify-ok{margin:0;color:var(--dsw-alias-state-success-primary);font-size:11px;line-height:16px}',
      '.dsh-collab-data-danger{padding-top:8px;border-top:0.5px solid var(--dsw-alias-border-l1)}',
      '.dsh-collab-data-detail{min-width:0}',
      '.dsh-collab-data-detail-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;min-width:0}',
      '@media (max-width:620px){.dsh-collab-data-card-head{align-items:center}.dsh-collab-data-settings-summary{padding:8px}.dsh-collab-data-settings-body{padding:8px}}',
    ].join('')

    function isSupervisorSessionSummary(summary, state) {
      const values = summary?.projectionValues ?? state?.projectionsBySession?.[summary?.id]?.values
      return values?.agentPreset === 'supervisor'
    }

    /** Best-effort turn lookup for tasks created before turn recording. */
    function taskTurnFromChat(chat, task) {
      if (chat === undefined || chat === null) return null
      const nodes = typeof chat.nodes?.values === 'function' ? chat.nodes.values() : []
      let found = null
      for (const node of nodes) {
        if (node?.kind !== 'tool-call') continue
        const root = node.data?.root
        const raw = typeof root?.call?.argsRaw === 'string'
          ? root.call.argsRaw
          : (typeof root?.argsRaw === 'string' ? root.argsRaw : '')
        if (raw.length === 0 || typeof root?.turn !== 'number') continue
        const idMatch = raw.match(/"taskId"\s*:\s*"([^"]+)"/u)
        if (idMatch?.[1] !== task.id && !raw.includes(JSON.stringify(task.title))) continue
        found = root.turn
      }
      return found
    }

    function CollabOfferButton({ entry, t, busy, onOffer }) {
      const [open, setOpen] = React.useState(false)
      const wrapRef = React.useRef(null)
      React.useEffect(() => {
        if (!open) return undefined
        const close = (event) => {
          if (wrapRef.current !== null && !wrapRef.current.contains(event.target)) setOpen(false)
        }
        const key = (event) => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', close)
        document.addEventListener('keydown', key)
        return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key) }
      }, [open])
      return h('span', { className: 'dsh-collab-offer-wrap', ref: wrapRef },
        h('button', {
          type: 'button',
          className: 'dsh-collab-board-button',
          'data-primary': 'true',
          disabled: busy,
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          onClick: () => setOpen(value => !value),
        }, t('board.offer'), h('span', { className: 'dsh-collab-offer-caret', 'aria-hidden': 'true' }, '▾')),
        open ? h('div', { className: 'dsh-collab-offer-menu', role: 'menu' },
          h('button', { type: 'button', role: 'menuitem', className: 'dsh-collab-offer-item', onClick: () => { setOpen(false); onOffer(entry, 'worker') } },
            h('span', { className: 'dsh-collab-offer-item-title' }, t('board.offerWorker')),
            h('span', { className: 'dsh-collab-offer-item-desc' }, t('board.offerWorkerDesc'))),
          h('button', { type: 'button', role: 'menuitem', className: 'dsh-collab-offer-item', onClick: () => { setOpen(false); onOffer(entry, 'auditor') } },
            h('span', { className: 'dsh-collab-offer-item-title' }, t('board.offerAuditor')),
            h('span', { className: 'dsh-collab-offer-item-desc' }, t('board.offerAuditorDesc')))) : null)
    }

    function CollabDataPanel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const sessions = props.useSessions(selectSnapshot)
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : undefined
      const [datasets, setDatasets] = React.useState([])
      const [sharedDatasets, setSharedDatasets] = React.useState([])
      const [supervisors, setSupervisors] = React.useState([])
      const [shareTarget, setShareTarget] = React.useState('')
      const [manifest, setManifest] = React.useState(null)
      const [qualityText, setQualityText] = React.useState('')
      const [qualityResult, setQualityResult] = React.useState(null)
      const [name, setName] = React.useState('')
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [selectedName, setSelectedName] = React.useState(null)
      const [writerSessionId, setWriterSessionId] = React.useState('')
      const [auditorSessionIds, setAuditorSessionIds] = React.useState([])
      const [auditPolicy, setAuditPolicy] = React.useState('all')
      const [workers, setWorkers] = React.useState([])
      const [auditors, setAuditors] = React.useState([])
      const [datasetPrefix, setDatasetPrefix] = React.useState('')
      const [prefixInput, setPrefixInput] = React.useState('')
      const [tree, setTree] = React.useState([])
      const [file, setFile] = React.useState(null)
      const [rounds, setRounds] = React.useState([])
      const [confirmDeprecate, setConfirmDeprecate] = React.useState(null)
      const [renameInput, setRenameInput] = React.useState('')
      const [confirmDelete, setConfirmDelete] = React.useState(null)
      const [deleted, setDeleted] = React.useState([])
      const [versionIds, setVersionIds] = React.useState([])
      const [compareFrom, setCompareFrom] = React.useState('')
      const [compareTo, setCompareTo] = React.useState('')
      const [compareResult, setCompareResult] = React.useState(null)
      const [detailTab, setDetailTab] = React.useState('files')
      const invoke = async (operation, args) => {
        let value = await props.dataPanel(sessionId, operation, args)
        for (let step = 0; step < 4; step += 1) {
          if (typeof value === 'string') { value = JSON.parse(value); continue }
          if (value !== null && typeof value === 'object' && value.ok === false) throw new Error(value.error?.message ?? 'operation failed')
          if (value !== null && typeof value === 'object' && 'value' in value && value.value !== undefined) { value = value.value; continue }
          break
        }
        return value
      }
      const load = async () => {
        if (sessionId === undefined) return
        try {
          const value = await invoke('dataList', {})
          setDatasets(value.datasets ?? [])
          setSharedDatasets(value.sharedDatasets ?? [])
          setSupervisors(value.supervisors ?? [])
          setWorkers(value.workers ?? [])
          setAuditors(value.auditors ?? [])
          setDatasetPrefix(value.datasetPrefix ?? '')
          setPrefixInput(value.datasetPrefix ?? '')
          setWriterSessionId(value.writerSessionId ?? '')
          setAuditorSessionIds(value.auditorSessionIds ?? (typeof value.auditorSessionId === 'string' && value.auditorSessionId.length > 0 ? [value.auditorSessionId] : []))
          setAuditPolicy(value.auditPolicy ?? 'all')
        } catch (failure) { setError(String(failure?.message ?? failure)) }
        try { const removed = await invoke('dataDeleted', {}); setDeleted(removed.datasets ?? []) } catch { /* optional */ }
      }
      React.useEffect(() => { void load() }, [sessionId])
      const create = async () => {
        if (name.trim().length === 0) return
        setNotice(null)
        setError(null)
        try {
          await invoke('dataCreate', { name: name.trim() })
          setName('')
          setNotice(t('data.created'))
          await load()
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const deprecate = async datasetName => {
        try {
          await invoke('dataDeprecate', { datasetName })
          setConfirmDeprecate(null)
          setSelectedName(null)
          setTree([])
          setFile(null)
          await load()
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const requestDeprecate = datasetName => {
        if (confirmDeprecate === datasetName) { void deprecate(datasetName); return }
        setConfirmDeprecate(datasetName)
      }
      const loadTree = async datasetName => {
        try { const value = await invoke('dataTree', { datasetName }); setTree(value.entries ?? []); setFile(null) } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const loadRounds = async datasetName => {
        try { const value = await invoke('dataRounds', { datasetName }); setRounds(value.rounds ?? []); setVersionIds(value.versions ?? []) } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const loadFile = async (datasetName, filePath) => {
        try { const value = await invoke('dataFile', { datasetName, path: filePath }); setFile({ path: value.path ?? filePath, content: value.content ?? '' }) } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const savePrefix = async () => {
        if (prefixInput.trim().length === 0) return
        setNotice(null)
        setError(null)
        try {
          await invoke('dataSetPrefix', { prefix: prefixInput.trim() })
          setNotice(t('data.prefixSaved'))
          await load()
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const setWriter = async sessionId => {
        try { await invoke('dataSetWriter', { sessionId }); setWriterSessionId(sessionId); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const addAuditor = async sessionId => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        try { await invoke('dataSetAuditor', { sessionId }); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const removeAuditor = async sessionId => {
        try { await invoke('dataRemoveAuditor', { sessionId }); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const setPolicy = async policy => {
        try { await invoke('dataSetAuditPolicy', { policy }); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const renameDataset = async datasetName => {
        const next = renameInput.trim()
        if (next.length === 0) return
        try {
          const value = await invoke('dataRename', { datasetName, newName: next })
          setRenameInput('')
          setSelectedName(value.dataset?.datasetName ?? next)
          setTree([])
          setRounds([])
          setCompareResult(null)
          await load()
          setNotice(t('data.renamed'))
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const deleteDataset = async datasetName => {
        if (confirmDelete !== datasetName) { setConfirmDelete(datasetName); return }
        try {
          await invoke('dataDelete', { datasetName })
          setConfirmDelete(null)
          setSelectedName(null)
          setTree([])
          setRounds([])
          setFile(null)
          setCompareResult(null)
          await load()
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const restoreDataset = async datasetName => {
        try { await invoke('dataRestore', { datasetName }); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const runCompare = async datasetName => {
        if (compareFrom.length === 0 || compareTo.length === 0) return
        try {
          const value = await invoke('dataCompare', { datasetName, fromVersion: compareFrom, toVersion: compareTo })
          setCompareResult(value.compare ?? null)
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const openDataset = (datasetName, dataset) => {
        setSelectedName(datasetName)
        setFile(null)
        setTree([])
        setRounds([])
        setManifest(null)
        setQualityResult(null)
        setConfirmDeprecate(null)
        setConfirmDelete(null)
        setShareTarget('')
        setRenameInput('')
        setDetailTab('files')
        setQualityText(dataset?.quality ? JSON.stringify(dataset.quality, null, 2) : '')
        if (datasetName !== null) { void loadTree(datasetName); void loadRounds(datasetName) }
      }
      const shareDataset = async datasetName => {
        if (shareTarget.length === 0) return
        try { await invoke('dataShare', { datasetName, supervisorId: shareTarget }); setShareTarget(''); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const unshareDataset = async (datasetName, supervisorId) => {
        try { await invoke('dataUnshare', { datasetName, supervisorId }); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const saveQuality = async datasetName => {
        let quality = null
        const text = qualityText.trim()
        if (text.length > 0) {
          try { quality = JSON.parse(text) } catch { setError('quality must be valid JSON'); return }
        }
        try { await invoke('dataSetQuality', { datasetName, quality }); setQualityResult(null); await load() } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const validateDataset = async datasetName => {
        try {
          const value = await invoke('dataValidate', { datasetName })
          setQualityResult(value.result ?? null)
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      const showManifest = async datasetName => {
        try {
          const value = await invoke('dataManifest', { datasetName })
          setManifest(value.manifest ?? null)
        } catch (failure) { setError(String(failure?.message ?? failure)) }
      }
      if (sessionId === undefined) return h('div', { className: 'dsh-collab-board' }, h('p', { className: 'dsh-collab-board-muted' }, t('data.supervisorOnly')))
      const selectedDataset = selectedName === null ? undefined : datasets.find(dataset => dataset.datasetName === selectedName)
      const datasetBadge = (text) => h('span', { className: 'dsh-collab-data-badge' }, text)
      const datasetBadges = dataset => [
        dataset.status === undefined ? null : datasetBadge(dataset.status),
        datasetBadge(`${t('data.version')}: ${dataset.currentVersion ?? '-'}`),
        dataset.activeRound === null || dataset.activeRound === undefined ? null : datasetBadge(`${t('data.round')}: ${dataset.activeRound}`),
        datasetBadge(dataset.fresh_date ? `${t('data.freshness')}: ${dataset.fresh_date}` : t('data.freshUnknown')),
      ].filter(Boolean)
      const renderDatasetCard = (dataset, shared = false) => h('div', { key: dataset.datasetName, className: 'dsh-collab-data-card' },
        h('div', { className: 'dsh-collab-data-card-head' },
          h('div', { className: 'dsh-collab-data-card-title' },
            h('span', { className: 'dsh-collab-data-name' }, dataset.displayName ?? dataset.datasetName),
            h('code', { className: 'dsh-collab-data-id' }, dataset.datasetName)),
          shared ? null : h('button', {
            type: 'button',
            className: 'dsh-collab-board-button',
            onClick: () => {
              const next = selectedName === dataset.datasetName ? null : dataset.datasetName
              openDataset(next, dataset)
            },
          }, selectedName === dataset.datasetName ? t('data.close') : t('data.manage'))),
        h('div', { className: 'dsh-collab-data-card-meta' },
          ...(shared
            ? [datasetBadge(`${t('data.version')}: ${dataset.currentVersion ?? '-'}`), datasetBadge(`${t('data.owner')}: ${sessionTitle(dataset.owner, sessions)}`)]
            : datasetBadges(dataset))))
      const rows = datasets.length === 0
        ? h('p', { className: 'dsh-collab-board-muted' }, t('data.empty'))
        : h('div', { className: 'dsh-collab-data-list' }, datasets.map(dataset => renderDatasetCard(dataset)))
      const sharedRows = sharedDatasets.length === 0
        ? null
        : h('div', { className: 'dsh-collab-data-list' }, sharedDatasets.map(dataset => renderDatasetCard(dataset, true)))
      const selectedBadges = selectedDataset === undefined ? [] : datasetBadges(selectedDataset)
      const includeDeleted = deleted.length === 0 ? null : h('div', { className: 'dsh-collab-data-field' },
        h('span', { className: 'dsh-collab-data-label' }, t('data.deletedDatasets')),
        h('div', { className: 'dsh-collab-data-tags' },
          ...deleted.map(item => h('span', { key: item.datasetName, className: 'dsh-collab-data-tag' },
            item.datasetName,
            h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void restoreDataset(item.datasetName) } }, t('data.restore'))))))
      const settings = h('details', { className: 'dsh-collab-data-settings' },
        h('summary', { className: 'dsh-collab-data-settings-summary' },
          h('span', { className: 'dsh-collab-board-section-title' }, t('data.ownerConfig')),
          h('span', { className: 'dsh-collab-data-chevron', 'aria-hidden': 'true' }, '▾')),
        h('div', { className: 'dsh-collab-data-settings-body' },
          h('div', { className: 'dsh-collab-data-field' },
            h('span', { className: 'dsh-collab-data-label' }, t('data.prefix')),
            h('div', { className: 'dsh-collab-data-inline' },
              h('input', { className: 'dsh-collab-board-input dsh-collab-data-prefix', value: prefixInput, placeholder: t('data.prefixPlaceholder'), onChange: event => setPrefixInput(event.target.value) }),
              h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void savePrefix() } }, t('data.savePrefix')),
              datasetPrefix.length === 0 ? null : h('span', { className: 'dsh-collab-board-muted' }, datasetPrefix))),
          h('div', { className: 'dsh-collab-data-field' },
            h('span', { className: 'dsh-collab-data-label' }, t('data.writer')),
            h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: writerSessionId, onChange: event => { void setWriter(event.target.value) } },
              h('option', { value: '' }, '-'),
              workers.map(workerId => h('option', { key: workerId, value: workerId }, sessionTitle(workerId, sessions))))),
          h('div', { className: 'dsh-collab-data-field' },
            h('span', { className: 'dsh-collab-data-label' }, t('data.auditor')),
            h('div', { className: 'dsh-collab-data-inline' },
              h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: '', onChange: event => { void addAuditor(event.target.value) } },
                h('option', { value: '' }, '-'),
                auditors.filter(auditorId => !auditorSessionIds.includes(auditorId)).map(auditorId => h('option', { key: auditorId, value: auditorId }, sessionTitle(auditorId, sessions)))),
              h('div', { className: 'dsh-collab-data-tags' },
                ...auditorSessionIds.map(auditorId => h('span', { key: auditorId, className: 'dsh-collab-data-tag' },
                  sessionTitle(auditorId, sessions),
                  h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void removeAuditor(auditorId) } }, '×')))))),
          h('div', { className: 'dsh-collab-data-field' },
            h('span', { className: 'dsh-collab-data-label' }, t('data.auditPolicy')),
            h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: auditPolicy, onChange: event => { void setPolicy(event.target.value) } },
              h('option', { value: 'all' }, t('data.policyAll')),
              h('option', { value: 'any' }, t('data.policyAny')),
              h('option', { value: 'majority' }, t('data.policyMajority')))),
          includeDeleted))
      return h('div', { className: 'dsh-collab-board dsh-collab-data' },
        h('style', null, BOARD_CSS),
        h('div', { className: 'dsh-collab-board-head' }, h('h2', { className: 'dsh-collab-board-title' }, t('data.title'))),
        h('p', { className: 'dsh-collab-board-muted' }, t('data.desc')),
        error === null ? null : h('p', { className: 'dsh-collab-board-error', role: 'alert' }, error),
        notice === null ? null : h('p', { className: 'dsh-collab-board-notice', role: 'status' }, notice),
        h('section', { className: 'dsh-collab-board-section' },
          h('div', { className: 'dsh-collab-data-section-head' },
            h('h3', { className: 'dsh-collab-board-section-title' }, t('data.datasets')),
            h('span', { className: 'dsh-collab-data-count' }, String(datasets.length))),
          h('div', { className: 'dsh-collab-data-create' },
            h('input', { className: 'dsh-collab-board-input dsh-collab-data-control', value: name, placeholder: t('data.namePlaceholder'), onChange: event => setName(event.target.value) }),
            h('button', { type: 'button', className: 'dsh-collab-board-button', 'data-primary': 'true', onClick: () => { void create() } }, t('data.create'))),
          rows),
        sharedDatasets.length === 0 ? null : h('section', { className: 'dsh-collab-board-section' },
          h('h3', { className: 'dsh-collab-board-section-title' }, t('data.sharedWithMe')),
          sharedRows),
        settings,
        selectedName === null ? null : h('section', { className: 'dsh-collab-board-section dsh-collab-data-detail' },
          h('div', { className: 'dsh-collab-data-detail-head' },
            h('div', { className: 'dsh-collab-data-card-title' },
              h('h3', { className: 'dsh-collab-board-section-title' }, selectedName),
              ...selectedBadges),
            h('button', {
              type: 'button',
              className: 'dsh-collab-board-button',
              onClick: () => { setSelectedName(null); setFile(null); setTree([]); setRounds([]); setCompareResult(null) },
            }, t('data.close'))),
          h('div', { className: 'dsh-collab-data-tabs', role: 'tablist' },
            ...[['files', 'data.tabFiles'], ['rounds', 'data.tabRounds'], ['access', 'data.tabAccess'], ['settings', 'data.tabSettings']].map(([key, label]) =>
              h('button', {
                key,
                type: 'button',
                role: 'tab',
                className: 'dsh-collab-data-tab',
                'data-active': detailTab === key ? 'true' : 'false',
                onClick: () => setDetailTab(key),
              }, t(label)))),
          detailTab === 'files' ? h('div', { className: 'dsh-collab-data-pane' },
            h('div', { className: 'dsh-collab-data-toolbar' },
              h('span', { className: 'dsh-collab-board-muted' }, t('data.manifest')),
              h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void showManifest(selectedName) } }, t('data.manifestShow'))),
            manifest === null ? null : h('div', { className: 'dsh-collab-data-manifest' },
              h('p', { className: 'dsh-collab-board-muted' }, `${manifest.version} · ${manifest.files.length}`),
              manifest.files.map(file => h('div', { key: file.path, className: 'dsh-collab-data-file-row' },
                h('code', { className: 'dsh-collab-data-file-path' }, file.path),
                h('span', { className: 'dsh-collab-board-muted' }, `${file.size} B ${file.sha256 ? file.sha256.slice(0, 12) : 'oversized'}`)))),
            h('div', { className: 'dsh-collab-data-tree' },
              tree.length === 0 ? h('p', { className: 'dsh-collab-board-muted' }, t('data.emptyTree')) : tree.map(entry => entry.type === 'dir'
                ? h('span', { key: entry.path, className: 'dsh-collab-data-tree-dir' }, entry.path + '/')
                : h('button', {
                    key: entry.path,
                    type: 'button',
                    className: 'dsh-collab-data-tree-file',
                    disabled: entry.path !== 'data.json' && entry.path !== 'dataset-spec.md' && entry.path !== 'data_spec.md',
                    onClick: () => { void loadFile(selectedName, entry.path) },
                  }, entry.path))),
            file === null ? null : h('div', { className: 'dsh-collab-data-preview-wrap' },
              h('span', { className: 'dsh-collab-data-label' }, `${t('data.filePreview')} · ${file.path}`),
              h('pre', { className: 'dsh-collab-data-preview' }, file.content))) : null,
          detailTab === 'rounds' ? h('div', { className: 'dsh-collab-data-pane' },
            rounds.length === 0 ? h('p', { className: 'dsh-collab-board-muted' }, t('data.noRounds')) : rounds.map(round => h('div', { key: round.id, className: 'dsh-collab-data-round' },
              h('div', { className: 'dsh-collab-data-round-head' },
                h('span', { className: 'dsh-collab-data-round-id' }, round.id),
                h('span', { className: 'dsh-collab-data-badge' }, round.status),
                round.archived ? h('span', { className: 'dsh-collab-data-badge' }, t('data.archived')) : null),
              ...round.audits.map(audit => h('p', { key: audit.auditorSessionId, className: 'dsh-collab-board-muted' },
                `${sessionTitle(audit.auditorSessionId, sessions)}: ${audit.decision}${audit.summary ? ` — ${audit.summary}` : ''}`)),
              ...round.verification.map(item => h('p', { key: `${item.auditorSessionId}:${item.path}`, className: item.ok ? 'dsh-collab-data-verify-ok' : 'dsh-collab-board-error' },
                `${item.ok ? '✓' : '✗'} ${item.path}`)))),
            h('div', { className: 'dsh-collab-data-toolbar dsh-collab-data-compare-toolbar' },
              h('span', { className: 'dsh-collab-board-muted' }, t('data.compare')),
              h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: compareFrom, onChange: event => setCompareFrom(event.target.value) },
                h('option', { value: '' }, '-'),
                versionIds.map(version => h('option', { key: version.id, value: version.id }, version.id))),
              h('span', { className: 'dsh-collab-board-muted' }, '→'),
              h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: compareTo, onChange: event => setCompareTo(event.target.value) },
                h('option', { value: '' }, '-'),
                versionIds.map(version => h('option', { key: version.id, value: version.id }, version.id))),
              h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void runCompare(selectedName) } }, t('data.compareRun'))),
            compareResult === null ? null : h('div', { className: 'dsh-collab-data-compare' },
              compareResult.comparable === false
                ? h('p', { className: 'dsh-collab-board-muted' }, compareResult.note ?? '')
                : h('div', null,
                  h('p', { className: 'dsh-collab-board-muted' }, `${t('data.added')}: ${compareResult.added.join(', ') || '-'}`),
                  h('p', { className: 'dsh-collab-board-muted' }, `${t('data.removed')}: ${compareResult.removed.join(', ') || '-'}`),
                  h('p', { className: 'dsh-collab-board-muted' }, `${t('data.changed')}: ${compareResult.changed.join(', ') || '-'}`)))) : null,
          detailTab === 'access' ? h('div', { className: 'dsh-collab-data-pane' },
            h('div', { className: 'dsh-collab-data-field' },
              h('span', { className: 'dsh-collab-data-label' }, t('data.sharedWith')),
              h('div', { className: 'dsh-collab-data-tags' },
                ...((selectedDataset?.sharedWith ?? []).map(supervisorId => h('span', { key: supervisorId, className: 'dsh-collab-data-tag' },
                  sessionTitle(supervisorId, sessions),
                  h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void unshareDataset(selectedName, supervisorId) } }, '×'))))),
              h('div', { className: 'dsh-collab-data-inline' },
                h('select', { className: 'dsh-collab-board-select dsh-collab-data-control', value: shareTarget, onChange: event => setShareTarget(event.target.value) },
                  h('option', { value: '' }, '-'),
                  supervisors.map(supervisorId => h('option', { key: supervisorId, value: supervisorId }, sessionTitle(supervisorId, sessions)))),
                h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void shareDataset(selectedName) } }, t('data.share')))),
            h('div', { className: 'dsh-collab-data-field' },
              h('span', { className: 'dsh-collab-data-label' }, t('data.qualityGate')),
              h('textarea', { className: 'dsh-collab-board-textarea dsh-collab-data-quality', value: qualityText, placeholder: '{"minRows": 1}', onChange: event => setQualityText(event.target.value) }),
              h('div', { className: 'dsh-collab-data-inline' },
                h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void saveQuality(selectedName) } }, t('data.saveQuality')),
                h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void validateDataset(selectedName) } }, t('data.validate'))),
              qualityResult === null ? null : h('p', { className: qualityResult.ok ? 'dsh-collab-data-verify-ok' : 'dsh-collab-board-error' },
                qualityResult.ok ? t('data.qualityOk') : `${t('data.qualityErrors')}: ${(qualityResult.errors ?? []).join('; ')}`))) : null,
          detailTab === 'settings' ? h('div', { className: 'dsh-collab-data-pane' },
            h('div', { className: 'dsh-collab-data-field' },
              h('span', { className: 'dsh-collab-data-label' }, t('data.rename')),
              h('div', { className: 'dsh-collab-data-inline' },
                h('input', { className: 'dsh-collab-board-input dsh-collab-data-control', value: renameInput, placeholder: t('data.renamePlaceholder'), onChange: event => setRenameInput(event.target.value) }),
                h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => { void renameDataset(selectedName) } }, t('data.rename')))),
            h('div', { className: 'dsh-collab-data-field dsh-collab-data-danger' },
              h('span', { className: 'dsh-collab-data-label' }, t('data.actions')),
              h('div', { className: 'dsh-collab-data-inline' },
                h('button', { type: 'button', className: 'dsh-collab-board-button', 'data-danger': 'true', onClick: () => { void deleteDataset(selectedName) } }, confirmDelete === selectedName ? t('data.confirmYes') : t('data.delete')),
                h('button', { type: 'button', className: 'dsh-collab-board-button', 'data-danger': 'true', onClick: () => requestDeprecate(selectedName) }, confirmDeprecate === selectedName ? t('data.confirmYes') : t('data.deprecate')),
                confirmDeprecate === selectedName ? h('button', { type: 'button', className: 'dsh-collab-board-button', onClick: () => setConfirmDeprecate(null) }, t('data.cancel')) : null))) : null))
    }

    function SupervisorBoardTab(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const mode = props.mode === 'workers' ? 'workers' : 'tasks'
      const [data, setData] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const noticeTimerRef = React.useRef(null)
      const [requestPage, setRequestPage] = React.useState(0)
      const [selectedRequestId, setSelectedRequestId] = React.useState(null)
      const [selectedTaskId, setSelectedTaskId] = React.useState(null)
      const [remoteOnly, setRemoteOnly] = React.useState(false)
      const chat = typeof props.useChat === 'function' ? props.useChat(snapshot => snapshot) : undefined
      const sessions = typeof props.useSessions === 'function' ? props.useSessions(selectSnapshot) : undefined
      React.useSyncExternalStore(collabDirectoryStore.subscribe, collabDirectoryStore.getVersion)
      const titleOf = id => sessionTitle(id, sessions)

      const load = async (showLoading = true) => {
        if (showLoading) setLoading(true)
        setError(null)
        try {
          const result = await props.panel(props.sessionId, 'board', {})
          if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
          setData(JSON.parse(result.value))
        } catch (failure) {
          setError(`${t('board.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setLoading(false)
        }
      }

      React.useEffect(() => {
        void load()
        const timer = window.setInterval(() => { void load(false) }, 3000)
        return () => window.clearInterval(timer)
      }, [props.sessionId])

      React.useEffect(() => {
        const reload = (event) => {
          const action = event?.detail?.action
          if (action === 'pin') setNotice(t('board.pinnedNotice'))
          else if (action === 'live') setNotice(t('board.liveNotice'))
          if (action !== undefined) {
            if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current)
            noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2600)
          }
          void load()
        }
        window.addEventListener('dsh-collab-board-refresh', reload)
        return () => { window.removeEventListener('dsh-collab-board-refresh', reload) }
      }, [props.sessionId])

      const offer = async (entry, role = 'worker') => {
        setBusy(true)
        setError(null)
        try {
          const result = await props.panel(props.sessionId, 'link', { worker: entry.sessionId, payload: { offer: true, role } })
          if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('dsh-collab-auth-changed'))
          await load()
        } catch (failure) {
          setError(`${t('board.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const unlink = async (workerId) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('board.confirmUnlink'))) return
        setBusy(true)
        setError(null)
        try {
          const result = await props.panel(props.sessionId, 'unlink', { worker: workerId })
          if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('dsh-collab-auth-changed'))
          await load()
        } catch (failure) {
          setError(`${t('board.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const resolveConflict = async (id, decision) => {
        setBusy(true)
        setError(null)
        try {
          const result = await props.panel(props.sessionId, 'conflictResolve', { id, decision })
          if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
          await load()
        } catch (failure) {
          setError(`${t('board.error')}: ${failure instanceof Error ? failure.message : String(failure)}`)
        } finally {
          setBusy(false)
        }
      }

      const workers = (data?.workers ?? [])
      const linked = (data?.relationships ?? [])
        .filter(rel => rel.offer === true)
        .map(rel => ({ ...rel, workerTitle: titleOf(rel.worker) }))
      const available = workers.filter(entry => !linked.some(rel => rel.worker === entry.sessionId))
      const subtasks = data?.subtasks ?? []
      const parentTasks = data?.tasks ?? []
      const visibleParentTasks = remoteOnly ? parentTasks.filter(task => task.remote === true) : parentTasks
      const requests = data?.requests ?? []
      const pendingConflicts = data?.conflicts ?? []
      const statusText = (status) => {
        const key = `status.${String(status)}`
        const localized = t(key)
        return localized === key ? String(status) : localized
      }
      const requestPageCount = Math.max(1, Math.ceil(requests.length / 5))
      const safeRequestPage = Math.min(requestPage, requestPageCount - 1)
      const pageRequests = requests.slice(
        safeRequestPage * 5,
        safeRequestPage * 5 + 5,
      )
      const pageRequestIds = pageRequests.map(request => request.id).join('\u0000')
      const selectedRequest = requests.find(request => request.id === selectedRequestId)
        ?? pageRequests[0]
        ?? null
      const selectedParentTask = selectedRequest === null
        ? null
        : (parentTasks.find(task => task.id === (selectedRequest.taskId ?? selectedRequest.projectId))
          ?? parentTasks.find(task => task.requestId === selectedRequest.id)
          ?? null)
      const selectedSubtasks = selectedParentTask === null
        ? []
        : subtasks.filter(task => (task.taskId ?? task.projectId) === selectedParentTask.id)
      React.useEffect(() => {
        if (requestPage !== safeRequestPage) setRequestPage(safeRequestPage)
      }, [requestPage, safeRequestPage])
      React.useEffect(() => {
        if (pageRequests.length === 0) {
          if (selectedRequestId !== null) setSelectedRequestId(null)
          return
        }
        if (!pageRequests.some(request => request.id === selectedRequestId)) {
          setSelectedRequestId(pageRequests[0].id)
        }
      }, [safeRequestPage, pageRequestIds, selectedRequestId])

      const focusTask = (task) => {
        let turn = Number.isInteger(task.assignedTurn)
          ? task.assignedTurn
          : (Number.isInteger(task.createdTurn) ? task.createdTurn : null)
        if (turn === null) turn = taskTurnFromChat(chat, task)
        if (turn === null) {
          setError(t('board.noLocation'))
          return
        }
        setError(null)
        try { props.openSession?.(props.sessionId) } catch { /* the current session may already be shown */ }
        let settled = false
        const chatScroller = () => {
          const anchor = document.querySelector('[data-turn-process], [data-turn-tail]')
          let node = anchor?.parentElement ?? null
          while (node !== null) {
            const style = window.getComputedStyle(node)
            if (/(auto|scroll)/u.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node
            node = node.parentElement
          }
          return document.scrollingElement
        }
        const nudgeOlderTurns = () => {
          const scroller = chatScroller()
          if (scroller === null) return
          scroller.scrollTop = 0
          scroller.dispatchEvent(new Event('scroll', { bubbles: true }))
        }
        const reveal = () => {
          if (settled) return
          const processElement = document.querySelector(`[data-turn-process="${turn}"]`)
          const tailElement = document.querySelector(`[data-turn-tail="${turn}"]`)
          const element = processElement !== null && processElement.getClientRects().length > 0
            ? processElement
            : (tailElement ?? processElement)
          if (element === null) {
            // DSH virtualizes long conversations; scrolling to the oldest loaded
            // turn asks the chat pager to render the page that owns this turn.
            nudgeOlderTurns()
            return
          }
          settled = true
          element.scrollIntoView({ behavior: 'smooth', block: 'center' })
          element.setAttribute('data-collab-focus', 'true')
          window.setTimeout(() => element.removeAttribute('data-collab-focus'), 1500)
        }
        reveal()
        for (const delay of [80, 180, 360, 700, 1200, 1800, 2500]) window.setTimeout(reveal, delay)
        window.setTimeout(() => { if (!settled) setError(t('board.notFound')) }, 3000)
      }

      const selectedTask = parentTasks.find(task => task.id === selectedTaskId) ?? null
      const selectedTaskSubtasks = selectedTask === null
        ? []
        : subtasks.filter(task => task.taskId === selectedTask.id).sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0))
      const taskModal = selectedTask === null ? null : h('div', {
        className: 'dsh-collab-task-modal-backdrop',
        onClick: () => setSelectedTaskId(null),
      },
        h('section', {
          className: 'dsh-collab-task-modal',
          role: 'dialog',
          'aria-modal': 'true',
          onClick: event => event.stopPropagation(),
        },
          h('div', { className: 'dsh-collab-board-head' },
            h('h3', { className: 'dsh-collab-board-section-title' }, selectedTask.title),
            h('button', {
              type: 'button',
              className: 'dsh-collab-board-button',
              onClick: () => setSelectedTaskId(null),
            }, t('board.close'))),
          h('p', { className: 'dsh-collab-board-muted' },
            `${selectedTask.id} · ${statusText(selectedTask.status)} · ${new Date(selectedTask.createdAt).toLocaleString()}`),
          h('h4', { className: 'dsh-collab-board-section-title' }, t('board.schedule')),
          selectedTaskSubtasks.length === 0
            ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyTasks'))
            : h('div', { className: 'dsh-collab-auth-list' }, selectedTaskSubtasks.map((subtask, index) => h('div', {
                key: subtask.id,
                className: 'dsh-collab-board-row',
              },
                h('span', { className: 'dsh-collab-board-status' }, String(index + 1)),
                h('span', { className: 'dsh-collab-board-status' }, subtask.kind === 'audit' ? 'audit' : 'execute'),
                h('span', { className: 'dsh-collab-board-row-main' }, subtask.title),
                h('span', { className: 'dsh-collab-board-muted' }, `${t('board.worker')}: ${titleOf(subtask.worker)}`),
                h('span', { className: 'dsh-collab-board-status' }, statusText(subtask.status)),
                h('code', { className: 'dsh-collab-board-id' }, subtask.createdAt === undefined ? '' : new Date(subtask.createdAt).toLocaleTimeString()))))))

      const headerActions = []
      headerActions.push(h('button', {
        type: 'button',
        className: 'dsh-collab-board-button',
        disabled: loading || busy,
        onClick: () => { void load() },
      }, t('board.refresh')))

      return h('div', { className: 'dsh-collab-board' },
        h('style', null, BOARD_CSS),
        h('div', { className: 'dsh-collab-board-head' },
          h('h2', { className: 'dsh-collab-board-title' }, mode === 'tasks' ? t('board.tasksTitle') : t('board.workersTitle')),
          h('div', { className: 'dsh-collab-board-actions' }, ...headerActions)),
        error === null ? null : h('p', { className: 'dsh-collab-board-error', role: 'alert' }, error),
        notice === null ? null : h('p', { className: 'dsh-collab-board-notice', role: 'status' }, notice),
        loading ? h('p', { className: 'dsh-collab-board-muted' }, t('board.loading')) : null,
        taskModal,
        mode === 'workers'
          ? h(React.Fragment, null,
              data?.ready === false
                ? h('p', { className: 'dsh-collab-board-muted' }, t('board.loading'))
                : null,
              h('section', { className: 'dsh-collab-board-section' },
                h('div', { className: 'dsh-collab-board-head' },
                  h('h3', { className: 'dsh-collab-board-section-title' }, t('board.workers')),
                  h('span', { className: 'dsh-collab-board-status' }, String(linked.length))),
                linked.length === 0
                  ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyWorkers'))
                  : linked.map(rel => h('div', {
                    key: rel.worker,
                    className: 'dsh-collab-board-row',
                    'data-clickable': 'true',
                    role: 'button',
                    tabIndex: 0,
                    title: t('board.viewDetails'),
                    onClick: () => openCapabilityDetail(props.sessionId, rel),
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      openCapabilityDetail(props.sessionId, rel)
                    },
                  },
                    h('span', { className: 'dsh-collab-board-row-main' }, titleOf(rel.worker)),
                    h('code', { className: 'dsh-collab-board-id' }, shortId(rel.worker)),
                    h('span', { className: 'dsh-collab-board-status' }, rel.role === 'auditor' ? 'auditor' : 'offer'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-collab-board-button',
                      disabled: busy,
                      onClick: (event) => {
                        event.stopPropagation()
                        void unlink(rel.worker)
                      },
                      onKeyDown: (event) => { event.stopPropagation() },
                    }, t('board.unlink'))))),
              h('section', { className: 'dsh-collab-board-section' },
                h('div', { className: 'dsh-collab-board-head' },
                  h('h3', { className: 'dsh-collab-board-section-title' }, t('board.available')),
                  h('span', { className: 'dsh-collab-board-status' }, String(available.length))),
                available.length === 0
                  ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyAvailable'))
                  : available.map(entry => h('div', { key: entry.sessionId, className: 'dsh-collab-board-row' },
                      h('span', { className: 'dsh-collab-board-row-main' },
                        titleOf(entry.sessionId),
                        typeof entry.capability?.description === 'string' && entry.capability.description.trim().length > 0
                          ? h('span', { className: 'dsh-collab-board-muted' }, ` · ${entry.capability.description.trim().slice(0, 120)}`)
                          : null),
                      h('code', { className: 'dsh-collab-board-id' }, shortId(entry.sessionId)),
                      h(CollabOfferButton, { entry, t, busy, onOffer: offer })))))
          : h(React.Fragment, null,
              pendingConflicts.length === 0 ? null : h('section', { className: 'dsh-collab-board-section' },
                h('div', { className: 'dsh-collab-board-head' },
                  h('h3', { className: 'dsh-collab-board-section-title' }, t('board.conflicts')),
                  h('span', { className: 'dsh-collab-board-status' }, String(pendingConflicts.length))),
                pendingConflicts.map(conflict => h('div', { key: conflict.id, className: 'dsh-collab-board-row' },
                  h('span', { className: 'dsh-collab-board-row-main' }, conflict.message),
                  h('code', { className: 'dsh-collab-board-id' }, conflict.code),
                  h('button', { type: 'button', className: 'dsh-collab-board-button', disabled: busy, onClick: () => { void resolveConflict(conflict.id, 'approve') } }, t('board.approve')),
                  h('button', { type: 'button', className: 'dsh-collab-board-button', disabled: busy, onClick: () => { void resolveConflict(conflict.id, 'reject') } }, t('board.reject'))))),
              h('section', { className: 'dsh-collab-board-section' },
                h('div', { className: 'dsh-collab-board-head' },
                  h('h3', { className: 'dsh-collab-board-section-title' }, t('board.requests')),
                  h('span', { className: 'dsh-collab-board-status' }, String(requests.length))),
                requests.length === 0
                  ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyRequests'))
                  : h(React.Fragment, null,
                      h('div', { className: 'dsh-collab-auth-list' },
                        pageRequests.map(request => h('div', {
                          key: request.id,
                          className: 'dsh-collab-board-row',
                          'data-selected': selectedRequest?.id === request.id ? 'true' : undefined,
                          'data-clickable': 'true',
                          role: 'button',
                          tabIndex: 0,
                          onClick: () => setSelectedRequestId(request.id),
                          onKeyDown: (event) => {
                            if (event.key !== 'Enter' && event.key !== ' ') return
                            event.preventDefault()
                            setSelectedRequestId(request.id)
                          },
                        },
                          h('span', { className: 'dsh-collab-board-row-main' },
                            request.title,
                            request.reason === undefined ? null : h('span', { className: 'dsh-collab-board-muted' }, ` · ${request.reason}`)),
                          h('code', { className: 'dsh-collab-board-id' }, titleOf(request.requester)),
                          h('span', { className: 'dsh-collab-board-status' }, statusText(request.status))))),
                      requestPageCount > 1
                        ? h('div', { className: 'dsh-collab-board-actions', 'data-align': 'start' },
                            h('button', {
                              type: 'button',
                              className: 'dsh-collab-board-button',
                              disabled: safeRequestPage === 0,
                              onClick: () => setRequestPage(page => Math.max(0, page - 1)),
                            }, t('board.prevPage')),
                            h('span', { className: 'dsh-collab-board-muted' }, `${safeRequestPage + 1} / ${requestPageCount}`),
                            h('button', {
                              type: 'button',
                              className: 'dsh-collab-board-button',
                              disabled: safeRequestPage >= requestPageCount - 1,
                              onClick: () => setRequestPage(page => Math.min(requestPageCount - 1, page + 1)),
                            }, t('board.nextPage')))
                        : null)),
              h('section', { className: 'dsh-collab-board-section' },
                h('div', { className: 'dsh-collab-board-head' },
                  h('h3', { className: 'dsh-collab-board-section-title' }, t('board.projects')),
                  h('button', {
                    type: 'button',
                    className: 'dsh-collab-board-button',
                    'data-primary': remoteOnly ? 'true' : 'false',
                    onClick: () => setRemoteOnly(value => !value),
                  }, t('board.remoteOnly')),
                  h('span', { className: 'dsh-collab-board-status' }, String(visibleParentTasks.length))),
                visibleParentTasks.length === 0
                  ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyTasks'))
                  : visibleParentTasks.map(task => h('div', {
                      key: task.id,
                      className: 'dsh-collab-board-row',
                      'data-clickable': 'true',
                      role: 'button',
                      tabIndex: 0,
                      onClick: () => setSelectedTaskId(task.id),
                      onKeyDown: (event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return
                        event.preventDefault()
                        setSelectedTaskId(task.id)
                      },
                    },
                      h('span', { className: 'dsh-collab-board-row-main' }, task.title),
                      h('code', { className: 'dsh-collab-board-id' }, task.id),
                      task.remote ? h('span', { className: 'dsh-collab-board-status' }, t('board.remote')) : null,
                      h('span', { className: 'dsh-collab-board-status' }, statusText(task.status))))),
              selectedRequest === null
                ? null
                : h('section', { className: 'dsh-collab-board-section' },
                    h('div', { className: 'dsh-collab-board-head' },
                      h('h3', { className: 'dsh-collab-board-section-title' }, selectedRequest.title),
                      h('span', { className: 'dsh-collab-board-status' }, statusText(selectedRequest.status))),
                    h('p', { className: 'dsh-collab-board-muted' },
                      `${t('board.requester')}: ${titleOf(selectedRequest.requester)}`),
                    selectedParentTask === null
                      ? h('p', { className: 'dsh-collab-board-muted' }, t('board.noLinkedTask'))
                      : h(React.Fragment, null,
                          h('div', { className: 'dsh-collab-board-head' },
                            h('h4', { className: 'dsh-collab-board-section-title' }, selectedParentTask.title),
                            h('span', { className: 'dsh-collab-board-status' }, t('board.parentTask')),
                            h('span', { className: 'dsh-collab-board-status' }, statusText(selectedParentTask.status))),
                          selectedSubtasks.length === 0
                            ? h('p', { className: 'dsh-collab-board-muted' }, t('board.emptyTasks'))
                            : selectedSubtasks.map(task => h('div', {
                                key: task.id,
                                className: 'dsh-collab-board-row',
                                'data-clickable': 'true',
                                role: 'button',
                                tabIndex: 0,
                                title: t('board.locate'),
                                onClick: () => focusTask(task),
                                onKeyDown: (event) => {
                                  if (event.key !== 'Enter' && event.key !== ' ') return
                                  event.preventDefault()
                                  focusTask(task)
                                },
                              },
                                h('span', { className: 'dsh-collab-board-row-main' }, task.title),
                                h('span', { className: 'dsh-collab-board-status' }, t('board.subtask')),
                                h('code', { className: 'dsh-collab-board-id' }, ` ${t('board.worker')}: ${titleOf(task.worker)}`),
                                h('span', { className: 'dsh-collab-board-locate', 'aria-hidden': 'true' }, '↗'),
                                h('span', { className: 'dsh-collab-board-status' }, statusText(task.status))))),
        )))
    }

    function CollabBoardTabTitle(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const { tab } = props.useTabInfo()
      return h('span', { className: 'dsh-collab-board-tab-title' },
        tab?.kind === WORKERS_TAB_KIND ? t('board.workersTitle') : t('board.tasksTitle'))
    }

    const GUIDE_COUNT_CSS = `
[data-sidebar-right-guide-entry="collabSupervisorTasks"]::after,
[data-sidebar-right-guide-entry="collabSupervisorWorkers"]::after,
[data-sidebar-right-guide-entry="collabSupervisorData"]::after{content:attr(data-collab-count);margin-left:auto;padding-left:12px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.4;white-space:nowrap;flex:none}
`

    function CollabGuideCounts(props) {
      React.useEffect(() => {
        let alive = true
        let timer
        const cache = new Map()
        const readValue = (raw) => {
          let value = raw
          if (typeof value === 'string') value = JSON.parse(value)
          if (value !== null && typeof value === 'object' && 'ok' in value) value = value.value
          if (typeof value === 'string') value = JSON.parse(value)
          return value
        }
        const apply = (card, kind, data) => {
          const relationships = Array.isArray(data?.relationships) ? data.relationships : []
          const tasks = Array.isArray(data?.tasks) ? data.tasks : []
          const datasets = Array.isArray(data?.datasets) ? data.datasets : []
          const text = kind === 'collabSupervisorTasks'
            ? `${tasks.filter(task => task.status === 'open').length}/${tasks.length}`
            : kind === 'collabSupervisorData'
              ? `${datasets.filter(dataset => dataset.status !== 'deprecated').length}/${datasets.length}`
              : String(relationships.filter(relationship => relationship.offer === true).length)
          card.setAttribute('data-collab-count', text)
        }
        const refresh = () => {
          if (!alive) return
          const cards = document.querySelectorAll('[data-sidebar-right-guide-entry="collabSupervisorTasks"], [data-sidebar-right-guide-entry="collabSupervisorWorkers"], [data-sidebar-right-guide-entry="collabSupervisorData"]')
          for (const card of cards) {
            const kind = card.getAttribute('data-sidebar-right-guide-entry')
            const sessionId = card.closest('[data-sidebar-right-session]')?.getAttribute('data-sidebar-right-session')
            if (sessionId === undefined || sessionId === null || kind === null) continue
            if (cache.has(sessionId)) {
              apply(card, kind, cache.get(sessionId))
              continue
            }
            Promise.resolve(props.loadBoard(sessionId)).then(raw => {
              if (!alive) return
              const data = readValue(raw)
              cache.set(sessionId, data)
              apply(card, kind, data)
            }).catch(() => {})
          }
        }
        const observer = new MutationObserver(() => {
          clearTimeout(timer)
          timer = setTimeout(refresh, 100)
        })
        observer.observe(document.body, { childList: true, subtree: true })
        refresh()
        const poll = setInterval(() => {
          if (document.querySelector('[data-sidebar-right-guide]') === null) return
          cache.clear()
          refresh()
        }, 2000)
        return () => { alive = false; observer.disconnect(); clearTimeout(timer); clearInterval(poll) }
      }, [])
      return null
    }

    function CollabGuideCountStyles() {
      return h('style', null, GUIDE_COUNT_CSS)
    }

    function CollabPresetMenuFilter(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackT
      React.useEffect(() => {
        const translatePresetCopy = () => {
          const pairs = [
            [COMPAT.labels.collab, t('preset.collabName')],
            [COMPAT.labels.supervisor, t('preset.supervisorName')],
            ['拥有独立的 .dsh-collab 工作目录、共享的 comm/ 目录和仅本会话可访问的 private/ 目录，并提供经过身份验证的会话间通信工具。', t('preset.collabDescription')],
            ['负责拆解需求、把子任务分派给已登记的功能会话、核验结果并完成交付；不提供任何实现类工具。', t('preset.supervisorDescription')],
          ]
          for (const node of document.querySelectorAll('span, div, p, button')) {
            if (node.children.length !== 0) continue
            const text = node.textContent ?? ''
            const pair = pairs.find(([source]) => text === source)
            if (pair !== undefined && pair[1] !== pair[0]) node.textContent = pair[1]
          }
        }
        const hideLockedPresets = () => {
          translatePresetCopy()
          for (const node of document.querySelectorAll('[role="menuitem"]')) {
            // The collab entry's own dropdown also uses role=menuitem.
            if (node.closest('.dsh-collab-new-menu') !== null) continue
            const text = node.textContent ?? ''
            if (!COMPAT.presetText.test(text)) continue
            node.hidden = true
            node.setAttribute('aria-hidden', 'true')
            node.style.setProperty('display', 'none', 'important')
          }
        }
        hideLockedPresets()
        const observer = new MutationObserver(hideLockedPresets)
        observer.observe(document.body, { childList: true, subtree: true })
        return () => observer.disconnect()
      }, [t])
      return null
    }

    function CollabPresetLockProbe(props) {
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : () => undefined
      const sessions = useSessions(selectSnapshot)
      const values = sessions?.byId?.[props.sessionId]?.projectionValues
        ?? sessions?.projectionsBySession?.[props.sessionId]?.values
      const locked = values?.agentPreset === 'collab' || values?.agentPreset === 'supervisor'
      React.useEffect(() => {
        if (!locked) return undefined
        const root = document.documentElement
        root.setAttribute('data-collab-preset-lock', 'true')
        return () => root.removeAttribute('data-collab-preset-lock')
      }, [locked])
      return h('style', null,
        `html[data-collab-preset-lock="true"] ${COMPAT.modeChip}{display:none!important}`)
    }

    function CollabSupervisorGuideBridge(props) {
      const sessions = props.useSessions(selectSnapshot)
      const main = Object.values(sessions?.byId ?? {})
        .find(summary => (summary.retainedBy?.mainView ?? 0) > 0)
      const preset = main?.projectionValues?.agentPreset
        ?? main?.agentPreset
        ?? main?.preset
        ?? sessions?.projectionsBySession?.[main?.id]?.values?.agentPreset
      React.useEffect(() => {
        const chip = document.querySelector('button[class*="_seat"]')?.textContent ?? ''
        const enabled = preset === 'supervisor' || chip.includes('超级会话') || chip.includes('Supervisor')
        props.setSupervisorGuide(enabled)
        Promise.resolve(props.loadDirectory?.()).then(snapshot => {
          if (snapshot !== undefined && snapshot !== null && snapshot.ok !== false) {
            collabDirectoryStore.applySnapshot(snapshot.sessions, snapshot.ready === true)
          }
        }).catch(() => {})
        return () => props.setSupervisorGuide(false)
      }, [preset, main?.id])
      return null
    }

    return {
      __test: { isCollabSummary, isSupervisorSessionSummary, parseBasePromptCommand, COMPAT },
      inject: ['slots', 'locale', 'uiWorkspace', 'sessions', 'remote', 'remote.commands', 'remote.collabAuth', 'uiConversation', 'layout', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        try { console.info('[collab] client build 2026-12-15 registry-mode diagnostic') } catch { /* diagnostic only */ }
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'collab-sessions: dictionaries')
        const authUnavailable = { ok: false, error: { code: 'collab-auth-unavailable', message: 'Collaboration authorization Remote is not loaded' } }
        const authPanel = {
          list: async () => ctx.remote.collabAuth === undefined ? authUnavailable : ctx.remote.collabAuth.list(),
          authorize: async (a, b) => ctx.remote.collabAuth === undefined ? authUnavailable : ctx.remote.collabAuth.authorize(a, b),
          revoke: async (a, b) => ctx.remote.collabAuth === undefined ? authUnavailable : ctx.remote.collabAuth.revoke(a, b),
        }
        const callPanel = (sessionId, operation, args) => {
          const auth = ctx.remote.collabAuth
          if (auth === undefined) return Promise.resolve(authUnavailable)
          const payload = args ?? {}
          if (operation === 'board' && typeof auth.board === 'function') return auth.board(sessionId)
          if (operation === 'link' && typeof auth.link === 'function') {
            return auth.link(sessionId, String(payload.worker ?? ''), JSON.stringify(payload.payload ?? {}))
          }
          if (operation === 'unlink' && typeof auth.unlink === 'function') {
            return auth.unlink(sessionId, String(payload.worker ?? ''))
          }
          if (operation === 'pin' && typeof auth.pin === 'function') {
            return auth.pin(sessionId, String(payload.worker ?? ''))
          }
          if (operation === 'live' && typeof auth.live === 'function') {
            return auth.live(sessionId, String(payload.worker ?? ''))
          }
          if (operation === 'baseGet' && typeof auth.baseGet === 'function') return auth.baseGet(sessionId)
          if (operation === 'baseSet' && typeof auth.baseSet === 'function') {
            return auth.baseSet(sessionId, String(payload.value ?? ''))
          }
          return auth.panel(sessionId, operation, JSON.stringify(payload))
        }

        let remotePanelDisposers = []
        const registerRemotePanel = () => {
          if (remotePanelDisposers.length > 0) return
          const loadDirectory = () => ctx.remote.collabAuth === undefined
            ? Promise.resolve(undefined)
            : ctx.remote.collabAuth.list().then(result => result?.ok === true ? result.value : result)
          remotePanelDisposers = [
            ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
              name: 'sidebar.panellist',
              id: 'collab-registry',
              order: 30,
              label: () => ctx.locale.bind(NS)('registry.tab'),
            }, CollabAuthIcon)),
            ctx.slots.inject('main', () => ctx.slots.register({
              name: 'main',
              key: 'collab-registry',
              locale: NS,
              inject: () => ({
                panel: callPanel,
                sessionId: GLOBAL_PANEL_SESSION,
                loadDirectory,
              }),
            }, CollabRegistryPanel)),
          ]
        }
        ctx.effect(() => () => {
          for (const dispose of remotePanelDisposers.splice(0)) {
            try { dispose?.() } catch { /* already disposed */ }
          }
        }, 'collab-sessions: remote registry panel')
        void Promise.resolve(ctx.remote.collabAuth?.list?.()).then(result => {
          if (result?.ok === true && result.value?.registry?.mode === 'remote') registerRemotePanel()
        }).catch(() => {})

        const panelCommand = async (sessionId, operation, args) => {
          try {
            const result = await callPanel(sessionId, operation, args)
            if (result === undefined || result.ok !== true) return result
            return {
              ok: true,
              value: { result: { kind: 'success', text: result.value } },
            }
          } catch (error) {
            return {
              ok: false,
              error: { code: 'collab-panel', message: error instanceof Error ? error.message : String(error) },
            }
          }
        }

        const mainSessionPreset = () => {
          const snapshot = ctx.sessions?.list?.getSnapshot?.()
          if (snapshot === undefined) return undefined
          const main = Object.values(snapshot.byId ?? {})
            .find(session => (session.retainedBy?.mainView ?? 0) > 0)
          return main?.projectionValues?.agentPreset
        }
        const originalOpenWorkspace = typeof ctx.uiWorkspace.openWorkspace === 'function'
          ? ctx.uiWorkspace.openWorkspace.bind(ctx.uiWorkspace)
          : undefined
        if (originalOpenWorkspace !== undefined) {
          const openWorkspacePreservingPreset = (workspaceId, beforeOpen, options) => {
            if (options === undefined) {
              const preset = mainSessionPreset()
              if (preset === 'collab' || preset === 'supervisor') {
                return originalOpenWorkspace(workspaceId, beforeOpen, { agentPreset: preset })
              }
            }
            return originalOpenWorkspace(workspaceId, beforeOpen, options)
          }
          ctx.uiWorkspace.openWorkspace = openWorkspacePreservingPreset
          ctx.effect(() => () => {
            if (ctx.uiWorkspace.openWorkspace === openWorkspacePreservingPreset) {
              ctx.uiWorkspace.openWorkspace = originalOpenWorkspace
            }
          }, 'collab:workspace-switch-preset')
        }

        const start = (preset = 'collab') => {
          try {
            // The navigation service targets the current Session's Workspace,
            // then the recent Workspace, exactly like the New Session button.
            const agentPreset = preset === 'supervisor' ? 'supervisor' : 'collab'
            ctx.uiWorkspace.startSession(undefined, { agentPreset })
          } catch (error) {
            console.error('[collab-sessions] could not start a collab session:', error)
            throw error
          }
        }

        ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({
          name: 'sidebar.session.action',
          id: 'collab-sessions',
          order: 5,
          locale: NS,
          inject: () => ({
            translate: ctx.locale.bind(NS),
            start,
          }),
        }, CollabNewSessionControls))

        ctx.slots.inject('sidebar.workspaces.session.row.action', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.row.action',
          id: 'collab-copy-title',
          order: 50,
          locale: NS,
        }, CollabCopySessionAction))

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'collab-copy-title',
          order: 500,
          locale: NS,
        }, CollabCopySessionMenuItem))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-copy-session-styles',
        }, CollabCopySessionStyles))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'collab-auth',
          order: 20,
          label: () => ctx.locale.bind(NS)('panel.label'),
        }, CollabAuthIcon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'collab-auth',
          locale: NS,
          inject: () => ({ auth: authPanel }),
        }, CollabAuthPanel))

        let supervisorGuide = false
        let tabTypeDisposers = []
        const registerTabTypes = (withGuide) => {
          for (const dispose of tabTypeDisposers.splice(0)) dispose()
          const t = ctx.locale.bind(NS)
          const taskGuide = withGuide
            ? [{ id: 'tasks', title: () => t('board.tasksTitle'), description: () => t('board.tasksGuide'), order: 20, icon: IconChecklistOutlineRegular }]
            : undefined
          const workerGuide = withGuide
            ? [{ id: 'workers', title: () => t('board.workersTitle'), description: () => t('board.workersGuide'), order: 21, icon: IconUserOutlineRegular }]
            : undefined
          const dataGuide = withGuide
            ? [{ id: 'data', title: () => t('data.title'), description: () => t('data.desc'), order: 22 }]
            : undefined
          tabTypeDisposers = [
            ctx.sidebarRightTabs.register({
              id: BOARD_TAB_ID,
              kind: BOARD_TAB_KIND,
              priority: 'builtin',
              title: () => t('board.tasksTitle'),
              guide: taskGuide,
            }),
            ctx.sidebarRightTabs.register({
              id: WORKERS_TAB_ID,
              kind: WORKERS_TAB_KIND,
              priority: 'builtin',
              title: () => t('board.workersTitle'),
              guide: workerGuide,
            }),
            ctx.sidebarRightTabs.register({
              id: 'collab-supervisor-data',
              kind: DATA_TAB_KIND,
              priority: 'builtin',
              title: () => t('data.title'),
              guide: dataGuide,
            }),
          ]
        }
        ctx.effect(() => {
          registerTabTypes(false)
          return () => { for (const dispose of tabTypeDisposers.splice(0)) dispose() }
        }, 'collab-sessions: supervisor tab types')
        const setSupervisorGuide = (enabled) => {
          if (supervisorGuide === enabled) return
          supervisorGuide = enabled
          registerTabTypes(enabled)
        }

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: BOARD_TAB_ID,
          locale: NS,
          inject: () => ({
            mode: 'tasks',
            panel: (sessionId, operation, args) => callPanel(sessionId, operation, args),
            openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
            openWorkers: (sessionId) => ctx.sidebarRight.openTab(WORKERS_TAB_KIND, { params: { sessionId } }),
          }),
        }, SupervisorBoardTab))

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: 'collab-supervisor-data',
          locale: NS,
          inject: () => ({ dataPanel: callPanel }),
        }, CollabDataPanel))

        ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: WORKERS_TAB_ID,
          locale: NS,
          inject: () => ({
            mode: 'workers',
            panel: (sessionId, operation, args) => callPanel(sessionId, operation, args),
            openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
          }),
        }, SupervisorBoardTab))

        for (const key of [BOARD_TAB_ID, WORKERS_TAB_ID]) {
          ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab.title',
            key,
            locale: NS,
          }, CollabBoardTabTitle))
        }

        ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
          name: 'conversation.session.header.actions',
          id: 'collab-session-id',
          order: -20,
          locale: NS,
          inject: () => ({ translate: ctx.locale.bind(NS) }),
        }, CollabSessionIdAction))

        ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'collab-preset-lock',
          order: 100,
        }, CollabPresetLockProbe))

        ctx.effect(
          () => ctx.uiConversation.events.register(collabAuthRefusedDefinition),
          'collab-sessions: authorization-refusal turn data',
        )

        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'collab-auth-refused',
          order: 25,
          locale: NS,
          inject: () => ({
            openAuth: () => ctx.layout.selectPanel('collab-auth'),
          }),
        }, CollabAuthRefusedTail))

        setBasePromptExecutor((sessionId, line) => {
          const command = parseBasePromptCommand(line)
          if (command === null) return Promise.resolve({ ok: false, error: { code: 'invalid-base', message: 'invalid base prompt command' } })
          if (command.operation === 'baseGet') return panelCommand(sessionId, 'baseGet')
          return panelCommand(sessionId, 'baseSet', { value: command.value })
        })

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-base-prompt',
          locale: NS,
        }, CollabBasePromptEditor))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-guide-counts',
          inject: () => ({ loadBoard: sessionId => callPanel(sessionId, 'board') }),
        }, CollabGuideCounts))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-guide-count-styles',
        }, CollabGuideCountStyles))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-supervisor-guide-bridge',
          inject: () => ({
            setSupervisorGuide,
            loadDirectory: () => ctx.remote.collabAuth === undefined
              ? Promise.resolve(undefined)
              : ctx.remote.collabAuth.list(),
          }),
        }, CollabSupervisorGuideBridge))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-preset-menu-filter',
          locale: NS,
        }, CollabPresetMenuFilter))

        setLinkExecutor((sessionId, line) => {
          const match = /^\/collab-link (pin|live|unlink) ([^\s]+)$/u.exec(line)
          if (match === null) return Promise.resolve({ ok: false, error: { code: 'invalid-link', message: 'invalid worker action' } })
          return panelCommand(sessionId, match[1], { worker: match[2] })
        })

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'collab-capability-detail',
          locale: NS,
        }, CollabCapabilityDetailOverlay))

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'collab-base-prompt',
          order: 40,
          locale: NS,
        }, CollabBasePromptMenuItem))

      },
    }
  },
})
