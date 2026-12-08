# DSH Collab Sessions

[English README](./README.md) | 简体中文

一个用于 DeepSeek Harness 的会话协作插件，提供：

- 左侧 New-session 区域的 **Collab** 入口；
- 两个内置 Agent preset：**协同会话** 与 **超级会话**；
- 每个会话独立的 `.dsh-collab/sessions/<sessionId>/` 工作目录；
- 经过双方人工授权的会话间消息；
- supervisor/worker 的任务、子任务与交付流；
- **worker / auditor** 单一角色，以及只读审计子任务；
- 通用的角色/提示词**冲突检测与审批**；
- supervisor 拥有的、带版本的**共享数据集**（writer/auditor 流程）；
- 规范化的 delivery 目录与脱敏 manifest。

## 术语

| 英文 | 中文 | 含义 |
|---|---|---|
| Collaboration session | 协同会话 | 参与协作的普通会话 |
| Supervisor session | 超级会话 | 负责任务编排的协调会话 |
| Collaboration authorization | 协同授权 | 双方授权页面及授权关系 |
| Task list | 任务列表 | supervisor 侧的任务/请求 tab |
| Registration center | 注册中心 | supervisor 侧的 offer/worker tab |

`Collab` 是产品简称；正式领域名称使用完整英文。

## 核心行为

| 领域 | 行为 |
|---|---|
| 会话身份 | Host 使用 `session-<uuid>`，同时记录在 `session.json` |
| 工作目录 | 每个会话拥有 `private/`、`comm/` 与 `session.json`，不创建新 Workspace |
| 消息 | 协同会话之间通过 `collab_send` / `collab_inbox`，使用 HMAC 认证 |
| 授权 | 双方必须互相授权；单边授权只显示为 pending |
| 任务 | 请求转换为任务；supervisor 创建子任务并分配给 worker |
| 审计角色 | 会话以 **worker** 或 **auditor** 身份被 offer；auditor 只读产物，只写自己的审计报告目录 |
| 冲突 | 角色/提示词冲突按 supervisor 隔离，可 approve / reject |
| 共享数据 | supervisor 拥有带版本的数据集：单一 writer + 可选 auditor，`draft → pending_audit → published` |
| 交付 | worker 在 `shared/<taskId>/artifacts` 发布产物 |
| 看板 | supervisor 右侧边栏包含 **Task list**、**Registration center** 与 **Shared data** |
| Preset | Collab preset 不出现在普通 New-session 菜单；DSH 在首轮后锁定 preset |
| Windows | 使用 PowerShell；per-session OS sandbox 关闭，由协作访问守卫兜底 |

## 使用

1. 从左侧 **Collab** 下拉选择 **协同会话** 或 **超级会话**；
2. 打开 **协同授权**，选择两个会话并双向授权；
3. supervisor 打开右侧边栏的 **Task list**、**Registration center** 与 **Shared data**；
4. 在 Registration center 通过角色菜单对 worker 执行 **Offer**（Worker / Auditor）；
5. supervisor 创建任务/子任务，worker 执行并交付；
6. 需要共享数据时，在 **Shared data** 选择 writer 与可选 auditor，再创建数据集。

## 共享数据与审计角色

supervisor 拥有带版本的共享数据集：

```text
<sharedRoot>/data/<datasetName>/
  data.json
  dataset-spec.md
  versions/v1/
```

每个 supervisor 在 `<sharedRoot>/data/.supervisors/<supervisorId>.json` 中配置：

- 唯一的数据 **writer**（offer worker）；
- 可选的 **auditor**（offer auditor）。

版本流程：

- 有 auditor：`draft` → `pending_audit` → `published`（current）；
- 无 auditor：`draft` → `published`（current）；
- `rejected` 版本是终态，不会成为 current；
- 其他 offer worker/auditor 只读 current；
- writer 只能写 draft/pending 版本目录。

supervisor 的 **Shared data** 页面用于选择 writer/auditor、创建与废弃数据集，并查看
`data.json`（格式化）与 `dataset-spec.md`。Agent 工具：
`collab_data_create`、`collab_data_list`、`collab_data_path`、
`collab_data_set_writer`、`collab_data_set_auditor`、`collab_data_begin_write`、
`collab_data_submit`、`collab_data_audit`、`collab_data_deprecate`。

## 会话元数据

`title` 与 `preset` 不再存储在 Collab registry 中。

Host 的 `SessionDirectory` 从 DSH session log / `sessionQuery` 解析：

- `title`
- `preset`
- `archived`
- `online`
- `workspace`

registry 只保留 Collab 自有状态：

```json
{
  "version": 1,
  "sessions": {
    "session-...": {
      "sessionId": "session-...",
      "originalCwd": "/path/to/workspace",
      "workdir": "/path/to/workspace/.dsh-collab/sessions/session-...",
      "createdAt": 0,
      "updatedAt": 0
    }
  },
  "ignored": []
}
```

`ignored` 是历史会话的 tombstone，避免 `scanWorkspaces` 再次加入。重新打开该会话时会自动移除 tombstone 并重新注册。

## 启动与 readiness

启动时 `SessionDirectory` 会：

1. 扫描 registry 中已知的 collab/supervisor 会话；
2. 通过 `sessionQuery` 读取 title/preset；
3. 批量 hydrate，限制并发并设置超时；
4. 标记每个 entry 的 `metadataReady`。

未 ready 的授权行仍然显示，但：

- 置灰；
- checkbox 禁用；
- hover 显示“会话元数据尚未就绪，暂不可选择”。

## 归档

归档/删除会话时：

- 撤销 authorization；
- 删除 relationships；
- 取消 tasks/requests；
- 释放 delivery sandbox；
- registry 标记 archived 或移除。

撤销归档时：

- 移除 tombstone；
- 恢复 registry；
- 重新读取 title/preset。

## 高级斜杠命令

四个底层命令**默认不注册**，因此不会出现在用户命令列表中：

```text
/collab-auth   授权列表/授权/撤销
/collab-base   读取/设置会话基础提示词
/collab-board  读取 supervisor 的关系、任务和 worker
/collab-link   建立/解除/pin/live worker 能力
```

它们用于自动化、调试和恢复。需要显式开启：

```json
{ "advancedCommands": true }
```

正常使用优先使用 UI：

| 命令 | UI 替代 |
|---|---|
| `/collab-auth` | **协同授权** |
| `/collab-base` | 会话提示词编辑 |
| `/collab-board` | **任务列表** / **注册中心** |
| `/collab-link` | **注册中心** 的 Offer / Pin / Live |

## 开发

```sh
cd dsh-collab
npm test
DSH_BROWSER_TEST=1 npm run test:browser

cd ../dsh-collab-api
node --test packages/dsh-collab-auth-api/test/*.test.mjs
```

## 发布

发布固化为 **staged package + 人工审批**：

```sh
cd dsh-collab-api/packages/dsh-collab-auth-api
npx npm@latest stage publish . --access public

cd ../../../dsh-collab
npx npm@latest stage publish . --access public
```

审批顺序：

1. auth-api；
2. sessions。

```sh
npx npm@latest stage list
npx npm@latest stage approve <auth-api-stage-id>
npx npm@latest stage approve <sessions-stage-id>
```

禁止直接 `npm publish`。两个包都审批通过并可在 registry 查到后，才创建 `vX.Y.Z` tag。

## 更多文档

- [English README](./README.md)
- [插件详细说明](./dsh-collab/README.md)
- [Auth API](./dsh-collab-api/README.md)
- [发布说明](./RELEASE-NOTES.md)
