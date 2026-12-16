# 共享数据框架使用手册

> 面向对象：在本框架之上开发应用（数据生产、数据审计、数据消费）的开发者。
> 版本：0.0.20（major/round 版本模型）

---

## 1. 概述

共享数据框架为协作会话提供**由 supervisor 拥有、版本化、可审计**的数据集。

核心概念：

| 概念 | 含义 |
|---|---|
| **dataset** | 一个共享数据集，名字全局唯一（`<prefix><name>`） |
| **major** | 对外发布的版本线，形如 `v1`、`v2` |
| **round** | 同一 major 下的一次审计轮次，形如 `v1.1`、`v1.2` |
| **audit** | 审计产物目录，位于轮次内 `audit/<auditorId>/` |
| **archive** | 终审通过后归档的轮次，位于 `archive/<major>/` |

版本关系：

```text
v1           已发布的 major（对外版本）
v1.1         第 1 轮（可能 rejected）
v1.2         第 2 轮（auditor 通过）
→ v1.2 通过后发布为 v1，v1.1/v1.2 归档到 archive/v1/
```

关键设计：**驳回轮次不等于驳回数据集**。轮次被驳回只是关闭该轮，下一次写入开启
`v1.2`，major 不升。这样多轮来回不会产生 `v1/v2/v3…` 的版本膨胀。

---

## 2. 目录设计

### 2.1 根目录

```text
<sharedRoot>/
  data/
    .supervisors/<supervisorId>.json      # 每个 supervisor 的角色配置
    .deleted/<datasetName>/               # 软删除的数据集（可恢复）
    <datasetName>/
      ...
```

- `sharedRoot` 默认是 `~/.dsh/collab/shared`，可通过插件配置 `sharedRoot` 覆盖；
- `data/` 下所有目录都是数据集，以 `.` 开头的目录（如 `.supervisors`）不是数据集。

### 2.2 数据集目录

```text
data/<datasetName>/
  data.json                    # 数据集元数据（schema v2）
  dataset-spec.md                 # 数据集说明模板
  versions/
    v1/                        # 已发布 major（内容快照）
      dataset-catalog.json
      dataset-spec.md
    v2.1/                      # 当前开放的审计轮次
      dataset-catalog.json
      dataset-spec.md
      audit/
        <auditorId>/
          report.md
          findings.json
  archive/
    v1/
      v1.1/                    # 终审通过后归档的轮次
        dataset-catalog.json
        dataset-spec.md
        audit/<auditorId>/...
      v1.2/
```

规则：

- `versions/vN/` 只在**发布后**出现，只放内容；
- `versions/vN.M/` 是轮次，内容 + `audit/`；
- `archive/vN/vN.M/` 是归档轮次，**只读**；
- 归档轮次默认不删除；配置 `archiveRetention: N` 后只保留最近 N 个 major，旧归档标记 `pruned`；
- 软删除的数据集移动到 `data/.deleted/<datasetName>/`，`data/` 下不再列出，可用 `collab_data_restore` 恢复。

> 注意区分：`data/<dataset>/data.json` 是框架维护的**数据集元数据**；
> `versions/<vN 或 vN.M>/dataset-catalog.json` 是 writer 维护的**数据内容**。
> 两者同名不同物。

### 2.3 `data.json`（schema v2）

```json
{
  "version": 2,
  "datasetName": "team-sales",
  "displayName": "Team sales",
  "description": "",
  "owner": "session-<supervisor>",
  "status": "published",
  "fresh_date": "2026-12-01",
  "currentVersion": "v1",
  "activeRound": "v2.1",
  "sharedWith": ["session-<other-supervisor>"],
  "quality": { "minRows": 100 },
  "createdAt": 1796000000000,
  "updatedAt": 1796000000000,
  "versions": [
    {
      "id": "v1.1",
      "kind": "round",
      "major": "v1",
      "round": 1,
      "status": "rejected",
      "createdAt": 1796000000000,
      "createdBy": "session-<writer>",
      "submittedAt": 1796000100000,
      "auditedAt": 1796000200000,
      "auditedBy": "session-<auditor>",
      "audit": {
        "auditorSessionId": "session-<auditor>",
        "decision": "reject",
        "summary": "step 3 failed",
        "evidence": [{ "path": "report.md", "sha256": "<64 hex>" }]
      },
      "archived": true,
      "archivePath": "archive/v1/v1.1"
    },
    {
      "id": "v1.2",
      "kind": "round",
      "major": "v1",
      "round": 2,
      "status": "approved",
      "audit": {
        "auditorSessionId": "session-<auditor>",
        "decision": "approve",
        "summary": "content accepted",
        "evidence": [{ "path": "report.md", "sha256": "<64 hex>" }]
      },
      "archived": true,
      "archivePath": "archive/v1/v1.2"
    },
    {
      "id": "v1",
      "kind": "major",
      "major": "v1",
      "status": "published",
      "publishedFrom": "v1.2",
      "publishedAt": 1796000300000,
      "archivePath": "archive/v1"
    }
  ]
}
```

字段说明：

| 字段 | 说明 |
|---|---|
| `version` | 元数据 schema 版本，当前为 `2` |
| `datasetName` | 数据集全名（含 prefix） |
| `owner` | supervisor session id |
| `status` | `draft` / `pending_audit` / `changes_requested` / `published` / `deprecated` |
| `currentVersion` | 已发布 major 的 id，没有则为 `null` |
| `activeRound` | 当前开放轮次 id，没有则为 `null` |
| `versions[]` | round 与 major 的统一列表，用 `kind` 区分 |
| `versions[].status`（round） | `draft` / `pending_audit` / `changes_requested` / `approved` / `rejected` |
| `versions[].status`（major） | `published` |
| `archived` / `archivePath` | 轮次是否已归档及归档相对路径 |
| `audits[]` | 多审计员时每个审计员的独立决定；`audit` 保留最后一个决定 |
| `publishedFrom` | 该 major 由哪一轮发布 |
| `sharedWith` | 只读共享给哪些 supervisor |
| `quality` | 质量门禁配置（`schema` / `requiredFields` / `minRows` / `maxFreshDays` / `maxBytes`） |
| `pruned` | 归档被保留策略裁剪后为 `true`，`archivePath` 为 `null` |

### 2.4 命名规则

| 对象 | 规则 |
|---|---|
| dataset name | 小写 slug：`^[a-z0-9][a-z0-9._-]*$`，总长 ≤ 63 |
| prefix | ≤ 8 字符，小写字母/数字/`._-`，全局唯一 |
| 全名 | `<prefix><name>`，例如 `team-sales` |
| major | `v1`、`v2`… |
| round | `<major>.<序号>`，例如 `v1.3` |

### 2.5 归档规则

终审 `approve` 时：

1. 该轮内容复制到 `versions/<major>/`；
2. 该 major 的**所有**轮次 `vN.1 … vN.M` 移动到 `archive/<major>/`；
3. `versions/` 只保留已发布 major 和当前开放轮次；
4. 配置 `archiveRetention: N` 时，只保留最近 N 个 major 的归档，更早的目录删除并标记 `pruned`。

---

### 2.6 应用共享数据目录（sharedDataPaths）

框架不内置任何目录名。应用通过插件配置声明自己需要的共享根目录：

```yaml
- id: dsh-collab-sessions
  config:
    sharedDataPaths:
      - data/.spec
      - data/.script
      - data/.quarantine
```

- 路径相对 `<sharedRoot>`，不能是绝对路径或包含 `..`；
- 声明后为**只读**：supervisor、任意数据 writer/auditor、以及有 offer 关系的 worker/auditor 都可读；
- 协作会话不能通过工具写入，文件由应用或运维在磁盘上准备；
- `collab_data_path { path: "data/.spec/AUDIT_SPEC.md" }` 返回声明目录下的绝对路径并绑定只读。

---

## 3. 数据角色设计

### 3.1 角色

| 角色 | 产生方式 | 职责 |
|---|---|---|
| **supervisor（owner）** | 创建数据集的会话 | 配置 prefix/writer/auditor、创建/弃用数据集、查看全部内容与审计 |
| **writer** | supervisor 指定的 worker | 在轮次内写数据内容 |
| **auditor** | supervisor 指定的 auditor | 在轮次内写审计产物，最终 approve/reject/request_changes |
| **offered worker** | 与 supervisor 有 offer 关系 | 只读当前已发布版本 |
| **shared supervisor** | 被 owner 共享的 supervisor | 只读当前版本，不能管理 |
| **shared reader** | 被共享 supervisor 的 worker | 只读当前版本 |
| **其他会话** | — | 无访问权限 |

> 单 supervisor 只有一个 **writer**，但可以有**多个 auditor**；发布结果由 `auditPolicy`（`all`/`any`/`majority`）决定。

### 3.2 角色配置

```text
data/.supervisors/<supervisorId>.json
```

```json
{
  "supervisor": "session-<supervisor>",
  "datasetPrefix": "team-",
  "writerSessionId": "session-<writer>",
  "auditorSessionIds": ["session-<auditor-a>", "session-<auditor-b>"],
  "auditPolicy": "all"
}
```

- 设置 writer 要求目标会话对 supervisor 有 **worker** offer；
- 设置 auditor 要求目标会话有 **auditor** offer；
- 修改角色只影响后续操作，不改写历史轮次的审计记录。

### 3.3 权限矩阵

| 路径 | supervisor | writer | auditor | offered worker | shared supervisor/worker |
|---|---|---|---|---|---|
| `data/<dataset>/data.json`（元数据） | 读写 | 不可见 | 不可见 | 不可见 | 不可见 |
| `versions/<currentVersion>/**`（当前已发布） | 读写 | 读 | 读 | 读 | 读 |
| 其他 `versions/vN/**` | 读写 | 读 | 读 | 不可见 | 不可见 |
| `versions/vN.M/dataset-catalog.json`、`dataset-spec.md` | 读写 | **写**（仅 draft / changes_requested） | 读 | 不可见 | 不可见 |
| `versions/vN.M/audit/**` | 读写 | 读 | **写**（仅 pending_audit） | 不可见 | 不可见 |
| `archive/**` | 读写 | 读 | 读 | 不可见 | 不可见 |
| 配置的 `sharedDataPaths` 目录 | 读 | 读 | 读 | 读 | 读 |

补充：

- writer 不能写 `audit/`；auditor 不能写轮次内容；
- 已发布/已驳回轮次的内容与审计产物都**只读**；
- 归档目录对所有角色只读（supervisor 也只在工具层可写元数据）；
- 过程数据（轮次历史、版本对比、审计证据）仅 owner / writer / auditor 可见；offered worker 与 shared reader 只能看到当前版本。

### 3.4 并发与一致性

- 每次元数据变更在 `data.json.lock` 上加文件锁，保证串行；
- 同一数据集同一时刻只有一个 `draft` 轮次；
- writer 重复 `begin_write` 会**复用**当前 draft，不会新建轮次。

---

## 4. 数据生产流程

### 4.1 初始化（supervisor）

```text
1. collab_data_set_prefix  { prefix: "team" }
2. 建立与 writer / auditor 的 offer 关系（collab offer 流程）
3. collab_data_set_writer  { sessionId: "<writer>" }
4. collab_data_set_auditor { sessionId: "<auditor>" }   # 可选
5. collab_data_create      { name: "sales", displayName: "Team sales" }
```

`collab_data_create` 返回的 `dataset.datasetName` 是 `team-sales`，后续工具都用这个全名。

### 4.2 生产轮次（writer）

```text
collab_data_begin_write { datasetName: "team-sales" }
→ { datasetName, version: "v1.1", path: ".../versions/v1.1" }
```

然后 writer 在返回的 `path` 下写内容：

```text
versions/v1.1/
  dataset-catalog.json   # 实际数据（JSON）
  dataset-spec.md   # 数据说明
```

writer 也可以调用 `collab_data_path` 确认当前轮次路径；当轮次为
`draft` 或 `changes_requested` 时，返回值中的 `write` 为 `true`。但
`collab_data_path` 只解析已有轮次，不会创建新轮次；首次写入或开启下一轮
必须调用 `collab_data_begin_write`。

```text
collab_data_submit { datasetName: "team-sales" }
```

- 有 auditor：轮次变为 `pending_audit`；
- 无 auditor：直接发布为 `v1` 并归档。

### 4.3 审计（auditor）

```text
collab_data_path { datasetName: "team-sales" }
→ path = versions/v1.1（pending 轮次）

# auditor 在 versions/v1.1/audit/<auditorId>/ 下写报告
sha256sum versions/v1.1/audit/<auditorId>/report.md

collab_data_audit {
  datasetName: "team-sales",
  version: "v1.1",
  decision: "approve",
  summary: "content accepted",
  evidence: [{ path: "report.md", sha256: "<64 hex>" }]
}
```

- `approve`：整个轮次内容（不含 `audit/`）复制到 `versions/v1/`，`v1.1` 归档到 `archive/v1/v1.1`，`currentVersion = "v1"`；
- `reject`：`v1.1` 关闭为 `rejected`，`currentVersion` 不变；
- `request_changes`：轮次回到 writer，继续修订**同一轮次**，重新提交后进入待审；
- `summary` 与 `evidence` 可选：`evidence` 的 `path` 相对 auditor 目录，框架会校验文件存在且 sha256 一致。
- supervisor 的共享数据页会列出每轮的审计员结论、摘要与 evidence 校验状态（✓/✗），归档轮次同样可查。

### 4.4 多轮迭代

```text
v1.1  rejected   （writer 根据审计意见修改）
v1.2  rejected
v1.3  approved → 发布为 v1
```

每次 reject 后 writer 再执行：

```text
collab_data_begin_write { datasetName: "team-sales" }
→ { version: "v1.2", path: ".../versions/v1.2" }
```

新轮次的内容复制自上一轮，但**不复制** `audit/`。

### 4.5 修改已发布版本

```text
currentVersion = "v1"
collab_data_begin_write { datasetName: "team-sales" }
→ { version: "v2.1" }
```

新 major 从 `v1` 的内容开始，按同样的流程审计、发布。

### 4.6 指定基线

`collab_data_begin_write` 的 `fromVersion` 可选：

| fromVersion | 行为 |
|---|---|
| 省略 | 开放轮次 → 下一轮；否则从 `currentVersion` 开新 major；否则 `v1.1` |
| 某个 round（同开放线） | 同 major 的下一轮，内容复制自该轮 |
| 某个 round（已发布 major） | 从该轮内容开新 major |
| 某个 major | 从该 major 内容开新 major |
| 未知 | 空轮次 |

### 4.7 追溯

```text
collab_data_history { datasetName: "team-sales" }
→ { currentVersion: "v1", activeRound: null, rounds: [...] }

collab_data_path { datasetName: "team-sales", version: "v1.1" }
→ path = archive/v1/v1.1（只读）
```

---

### 4.8 数据集生命周期

- `collab_data_rename`：重命名数据集，保留版本与归档；
- `collab_data_delete`：软删除到 `data/.deleted/<name>/`，`collab_data_list` 不再显示；
- `collab_data_restore`：从 `.deleted` 恢复；
- `collab_data_compare`：比较两个版本的 `dataset-catalog.json`，返回 `added` / `removed` / `changed` 路径；
- `collab_data_rollback`：以旧版本为基线开新轮次并提交（有 auditor 时进入待审）。
- `archiveRetention` 配置保留最近 N 个 major 的归档；更早的归档会被删除，对应轮次标记 `pruned`。

### 4.9 消费方清单与跨 supervisor 共享

- `collab_data_manifest` 返回版本路径、文件大小与 sha256，便于下游消费；
- 省略 `version` 时使用 `currentVersion`，并排除 `audit/`；
- `collab_data_share` 把 `currentVersion` 只读共享给其他 supervisor 的 worker；
- 被共享的 supervisor 本人也能看到该数据集（只读、仅当前版本），面板显示在“共享给我”；
- 共享 supervisor 没有管理权限：重命名/删除/归档/共享/设置质量/审计均被服务端拒绝；
- 共享只读：不能写，也不能读 `audit/` / `archive/`；
- 过程数据（轮次历史、版本对比、审计证据）仅 owner / writer / auditor 可见；普通 worker 与共享读者只看到当前版本。
- `collab_data_unshare` 撤销共享。

### 4.10 质量门禁

`collab_data_set_quality` 可设置：

- `schema`：JSON Schema 子集（type/required/properties/items/enum/minimum/maximum/minItems/maxItems）；
- `requiredFields`：每行必须包含的字段；
- `minRows`：数组最小行数；
- `maxFreshDays`：`fresh_date` 距今天数上限。
- `maxBytes`：`dataset-catalog.json` 大小上限。

submit 时校验；失败返回 `dataset quality check failed: ...`，草稿保留。
`collab_data_validate` 可在不提交的情况下检查当前或指定版本。

### 4.11 面板集成

- 共享给：添加/移除 supervisor；
- 质量门禁：JSON 编辑、保存、校验；
- 清单：查看当前版本文件与 sha256。

## 5. 工具参考

| 工具 | 调用方 | 参数 | 返回 |
|---|---|---|---|
| `collab_data_list` | 任意可见会话 | — | `{ datasets }` |
| `collab_data_path` | 可读会话 | `datasetName`, 可选 `version` | `{ datasetName, path, read, write, auditDir?, auditWrite? }` |
| `collab_data_create` | supervisor | `name`, `displayName?`, `description?`, `freshDate?` | `{ dataset }` |
| `collab_data_set_prefix` | supervisor | `prefix` | `{ config }` |
| `collab_data_set_writer` | supervisor | `sessionId` | `{ config }` |
| `collab_data_set_auditor` | supervisor | `sessionId` | `{ config }`（追加审计员） |
| `collab_data_remove_auditor` | supervisor | `sessionId` | `{ config }` |
| `collab_data_set_audit_policy` | supervisor | `policy`（`all`/`any`/`majority`） | `{ config }` |
| `collab_data_begin_write` | writer | `datasetName`, 可选 `fromVersion` | `{ datasetName, version, path }` |
| `collab_data_submit` | writer | `datasetName` | `{ dataset }` |
| `collab_data_audit` | 任一 auditor | `datasetName`, `version`, `decision`（`approve`/`reject`/`request_changes`）, `summary?`, `evidence?` | `{ dataset }` |
| `collab_data_verify` | supervisor/writer/auditor/offer | `datasetName`, `version` | `{ results }` |
| `collab_data_history` | supervisor/writer/auditor/offer | `datasetName`, 可选 `major` | `{ currentVersion, activeRound, rounds }` |
| `collab_data_deprecate` | supervisor | `datasetName` | `{ dataset }` |
| `collab_data_rename` | supervisor | `datasetName`, `newName` | `{ dataset }` |
| `collab_data_delete` | supervisor | `datasetName` | `{ dataset }`（软删除） |
| `collab_data_restore` | supervisor | `datasetName` | `{ dataset }` |
| `collab_data_compare` | 可读会话 | `datasetName`, `fromVersion`, `toVersion` | `{ added, removed, changed }` |
| `collab_data_rollback` | writer | `datasetName`, `fromVersion` | `{ version, from }` |
| `collab_data_manifest` | 可读会话 | `datasetName`, `version?` | `{ datasetName, version, path, files }` |
| `collab_data_share` | supervisor | `datasetName`, `supervisorId` | `{ dataset }` |
| `collab_data_unshare` | supervisor | `datasetName`, `supervisorId` | `{ dataset }` |
| `collab_data_set_quality` | supervisor | `datasetName`, `quality?` | `{ dataset }` |
| `collab_data_validate` | 可读会话 | `datasetName`, `version?` | `{ version, ok, errors }` |

`collab_data_path` 的解析规则：

1. 指定 `version`：
   - supervisor/writer/auditor 可解析任意版本；
   - 其他会话只能解析 `currentVersion`；
   - 归档轮次解析到 `archive/...`；
2. 未指定 `version`：
   - supervisor/writer/auditor：`activeRound` → `currentVersion`；
   - offered worker：`currentVersion`。

`write` 的语义：

- writer 且解析到的轮次为 `draft` 或 `changes_requested` 时为 `true`；
- 其他情况为 `false`；
- 路径工具只解析已有轮次；writer 首次写入或开始下一轮时必须先调用
  `collab_data_begin_write`；
- auditor 在 `pending_audit` 轮次还会收到 `auditDir` 和 `auditWrite: true`，
  仅该目录可写。

---

## 6. 状态机与不变量

### 6.1 round 状态

```text
draft ──submit──▶ pending_audit
pending_audit ──approve──▶ approved
pending_audit ──reject───▶ rejected
pending_audit ──request_changes──▶ changes_requested
changes_requested ──submit──▶ pending_audit
```

- `draft`：writer 可写内容；
- `pending_audit`：内容冻结，auditor 可写 `audit/`；
- `changes_requested`：writer 可继续修订同一轮次；
- `approved` / `rejected`：轮次冻结，只读。

### 6.2 dataset 状态

| 情况 | status |
|---|---|
| 存在 `pending_audit` 轮次 | `pending_audit` |
| 存在 `draft` 轮次 | `draft` |
| 存在 `changes_requested` 轮次 | `changes_requested` |
| 无开放轮次且有 `currentVersion` | `published` |
| 被 supervisor 弃用 | `deprecated` |

### 6.3 不变量

1. 轮次提交后冻结；`changes_requested` 时 writer 可继续修订同一轮次，重新提交后再次冻结；
2. 审计证据（`audit/`）在轮次关闭后不可篡改；
3. `archive/` 只读；保留数量由 `archiveRetention` 控制；
4. `currentVersion` 只指向已发布 major；
5. 同一数据集同一时刻只有一个 draft。

---

## 7. 应用开发指南

### 7.1 数据内容建议

- `dataset-catalog.json` 保持结构化、可增量消费；大文件另放版本目录下的其他文件；
- `dataset-spec.md` 写清楚字段、时点语义、覆盖范围，作为审计依据；
- `fresh_date` 表示数据时点，审计最常检查项。

### 7.2 审计报告建议

```text
versions/<round>/audit/<auditorId>/
  report.md        # 结论 + 理由
  findings.json    # 机器可读的问题列表
```

- 报告只写自己的 `audit/<auditorId>/`，不要改轮次内容；
- 调用 `collab_data_audit` 时用 `summary` 附结论、用 `evidence` 附报告/发现的 sha256，框架会校验文件与哈希；
- 报告应引用具体字段/行，便于 writer 在下一轮修复。

### 7.3 幂等与重试

- `begin_write` 幂等：已有 draft 时复用；
- `submit` 对已提交轮次会报错（无 draft）；
- 网络/并发失败时，重新读取 `collab_data_history` 判断当前状态再重试。

### 7.4 错误处理

| 错误信息 | 原因 | 处理 |
|---|---|---|
| `configure a dataset name prefix before ...` | 未设 prefix | 先 `collab_data_set_prefix` |
| `dataset prefix is already in use ...` | prefix 冲突 | 换一个 |
| `session is not the designated data writer` | 非 writer | 由 supervisor 设置 writer |
| `session is not the designated data auditor` | 非 auditor | 由 supervisor 设置 auditor |
| `no draft version to submit` | 没有 draft | 先 `begin_write` |
| `version is not pending audit` | 轮次状态不对 | 先确认已 submit |
| `unknown dataset version` | 版本不存在 | 用 `collab_data_history` 确认 |
| `dataset version is not readable by this session` | 无读权限 | 只能读 `currentVersion`，或申请角色 |

### 7.5 迁移兼容

旧数据（schema v1）在**第一次写入**时自动迁移：

- 已发布的 `versions/vN/` 保持为 major；
- draft/pending/rejected 的 `versions/vN/` 重命名为 `versions/vN.1/`。

迁移是单向的；升级前建议备份 `data/` 目录。

---

## 8. 故障排查

| 现象 | 检查 |
|---|---|
| 看不到数据集 | 会话是否 owner/writer/auditor/offer；`collab_data_list` |
| 写内容被拒 | 轮次是否 `draft`、是否在 `audit/` 下写 |
| 审计写被拒 | 轮次是否 `pending_audit`、路径是否在自己的 `audit/<auditorId>/` |
| 归档后找不到轮次 | 用 `collab_data_path(version=...)`，它会解析到 `archive/` |
| 版本号跳跃 | `v1.1 → v1.2` 是轮次递增；`v1 → v2` 只在发布后新开 major |
| 工具缺失或会话异常 | 用 `collab_doctor` 查看当前 preset 就绪状态与空白/陈旧会话 |

---

## 9. 附录：术语表

| 术语 | 说明 |
|---|---|
| offer | supervisor 给某会话的 worker/auditor 关系 |
| draft | writer 正在编辑、尚未提交的轮次 |
| pending_audit | 已提交、等待审计的轮次 |
| approved | 审计通过、已发布为 major 的轮次 |
| rejected | 审计驳回、已关闭的轮次 |
| archive | 终审通过后归档的轮次目录 |
