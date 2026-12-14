# 远程协同：组织级注册中心与远程数据共享（方案调研）

> 状态：探索性设计，未实现。目标是为后续版本提供可落地的架构选择与分阶段计划。

## 1. 背景与目标

当前 `@xmodelin/dsh-collab-sessions` 的协作能力完全在**单机本地**：

- 注册中心是 `<collabDir>/registry.json`，只记录本机会话；
- 关系（offer/授权）、任务、请求都落本机文件；
- 共享数据在 `<sharedRoot>/data/`，靠本地文件锁与目录权限；
- 调度只发生在同一台机器上的 supervisor 与 worker 之间。

目标：

1. **组织级远程注册中心**：以组织（org）为单位，用户把自己的 agent 协同会话注册到远程注册中心，暴露能力；supervisor 会话可以发现并调度这些会话。
2. **组织级远程数据共享**：以组织为边界，把共享数据集放到 OSS / 网盘 / GitHub / GitLab 等外部存储，保持现有 major/round、审计、manifest、权限语义。

非目标（本阶段不做）：

- 跨组织联邦与计费；
- 替代 DSH core 的 agent 运行时；
- 把 LLM 推理集中到服务端。

## 2. 现状与约束

### 2.1 本地模型

| 能力 | 当前实现 | 远程化的关键差异 |
|---|---|---|
| 会话注册 | `registry.json`，sessionId/preset/workdir/updatedAt | 会话是短生命周期、可能在 NAT 后 |
| 关系 | supervisor↔worker offer、grants | 需要跨主机身份与同意（consent） |
| 调度 | 任务/请求直接写文件、唤醒同机会话 | 需要消息路由、离线队列、幂等 |
| 数据 | 本地 `DataStore`，文件锁 | 无共享文件系统，需要对象存储与 CAS |
| 权限 | 本机 guard + sandbox | 需要服务端 ACL + 签名 URL/令牌 |
| 审计 | 本地 `audit/` + sha256 | 证据需远端不可篡改、可复核 |

### 2.2 约束

- **会话短暂**：agent 会话可能随时关闭，注册信息必须有 lease/TTL。
- **NAT/防火墙**：用户机器通常不可入站，注册中心应支持**反向通道**。
- **数据重力**：大数据集不适合频繁跨网搬运，需要就近缓存与按需拉取。
- **提示注入**：注册中心返回的元数据会进入 agent 上下文，必须结构化、可校验、不可执行。
- **凭据安全**：用户机器上的 token 只能最小权限、短时效。

## 3. 总体架构

控制面与数据面分离。**边界见 [ADR-0009](adr/0009-registry-control-plane-boundary.md)**：

- Registry 只承载控制面：注册、心跳、发现、presence/lease、授权、审计控制事件，
  以及 `task.assign` / `ack` / `task.result` 这类小型控制消息；
- **不转发**聊天全文、文件/数据集字节、日志流或高频业务事件；
- 单条控制消息有硬上限（建议默认 64 KiB，可配置），超限拒绝；
- 远程任务只传 `payloadRef` / manifest 引用，内容走数据面；
- 远程聊天（若未来需要）走独立 relay 或独立消息总线，不复用 registry；
- registry 内部可以使用消息总线，但不对外暴露为通用消息服务。

架构图：

```text
┌──────────────┐    OIDC/JWT     ┌──────────────────────────┐
│ DSH Session  │ ──────────────▶ │  Org Registry Service     │
│ (agent host) │                 │  - sessions / offers      │
│              │ ◀── reverse WS ─│  - tasks / events         │
└──────┬───────┘                 │  - ACL / audit            │
       │                         └──────────┬───────────────┘
       │ presigned PUT/GET                  │
       ▼                                    ▼
┌──────────────────────────────────────────────────────────┐
│ Data Plane: Object Storage (S3/OSS) / WebDAV / Git        │
│   blobs by sha256, manifests, immutable rounds            │
└──────────────────────────────────────────────────────────┘
```

组件：

- **Registry Service**：会话注册、能力发现、offer/授权、任务编排、事件审计。
- **Presence/Event Bus**：Redis/NATS，负责在线状态、反向通道推送、任务事件。
- **Data Gateway**：数据 API + 预签名 URL，屏蔽后端存储差异。
- **DSH Plugin Adapter**：把现有工具映射到远程 API；本地模式保持默认。
- **Connector（可选）**：企业内网到注册中心的出站代理。

连接模式：

1. **直连**：会话公网可达（少见），注册中心直接回调。
2. **反向通道（推荐）**：会话主动建立 WSS/gRPC 流，注册中心通过流下发任务。
3. **存储转发**：离线时任务入队，会话重连后拉取（at-least-once + 幂等键）。

## 4. 远程注册中心

### 4.1 身份与租户

- **组织**：`orgId`，绑定企业 IdP（OIDC/SAML）。
- **用户**：`userId`，来自 IdP。
- **Agent**：`agentId`，用户创建的 agent 身份（可有多台设备/多个会话）。
- **会话**：`sessionId`，一次运行实例；注册时绑定 `agentId` 与短期 token。

令牌：

- 用户登录 → OIDC access token（短时）；
- 会话注册 → registry 签发 **session token**（绑定 org/session/能力，TTL = lease）；
- 服务间 → mTLS 或 service token。

### 4.2 注册与能力模型

注册请求：

```json
{
  "orgId": "org-quant",
  "agentId": "agent-7f3c",
  "sessionId": "session-...",
  "preset": "collab",
  "labels": { "team": "quant", "region": "cn-sh" },
  "capabilities": [
    { "name": "data.produce", "version": "1", "meta": { "datasetPrefix": "quant-" } },
    { "name": "tool.python", "version": "1" }
  ],
  "transport": { "mode": "reverse-ws", "endpoint": "wss://registry.example.com/v1/stream" },
  "leaseSeconds": 60
}
```

- 心跳续约；过期自动下线。
- 能力是**声明式**的：名称 + 版本 + 元数据；服务端只做匹配，不执行。
- 能力元数据必须有 JSON Schema，避免自由文本进入 prompt。

### 4.3 发现与调度

- `discover`：按 `orgId + capability + labels + online` 查询候选会话。
- supervisor 创建任务：

```json
{
  "target": { "selector": { "capability": "data.produce", "labels": { "team": "quant" } } },
  "task": { "kind": "data.round", "datasetId": "quant-sales", "deadline": "..." },
  "idempotencyKey": "..."
}
```

- 注册中心匹配 → 通过反向流下发 `task.assign` → 会话 `accept/reject` → 执行 → 结果 manifest 回传。
- 注册中心只路由控制消息；任务内容用 `payloadRef`，聊天/文件不进入此通道（ADR-0009）。
- 离线：任务入队，TTL 内重连可领取；重复投递由 `idempotencyKey` 去重。
- 取消/超时：服务端事件 + 会话侧检查点。

### 4.4 授权与信任

- **offer/consent**：worker 的所有者必须显式接受 supervisor 的 offer；
- **grant**：supervisor 与 worker 之间的双向授权（沿用现有语义）；
- **capability token**：任务级短时令牌，限定动作与数据范围；
- **组织边界**：默认同 org 可见；跨 org 需要显式信任关系（P3）。

### 4.5 数据模型（草案）

```text
organizations(org_id, name, idp_issuer, idp_client_id)
users(org_id, user_id, email, display_name)
agents(org_id, agent_id, user_id, public_key, created_at)
sessions(org_id, session_id, agent_id, preset, labels, capabilities,
         transport, lease_expires_at, status, last_seen_at)
offers(id, org_id, supervisor_session, worker_session, role, status, created_at)
tasks(id, org_id, supervisor_session, target_session, payload_ref,
      status, deadline, idempotency_key, created_at, updated_at)
events(id, org_id, type, session_id, payload, created_at)  -- append-only
```

### 4.6 API 草案

```text
POST   /v1/sessions                     注册（返回 session token）
POST   /v1/sessions/{id}/heartbeat      续约
DELETE /v1/sessions/{id}                注销
GET    /v1/sessions?capability=&label=  发现
POST   /v1/offers                       发起 offer
POST   /v1/offers/{id}/accept|reject    同意/拒绝
POST   /v1/tasks                        创建任务
GET    /v1/tasks/{id}                   查询
POST   /v1/tasks/{id}/cancel            取消
GET    /v1/stream                       WebSocket 反向通道
GET    /v1/events?since=                审计事件
```

### 4.7 与现有插件的映射

| 本地概念 | 远程对应 |
|---|---|
| `registry.json` | `sessions` 表 + lease |
| `relationships`（offer/role） | `offers` 表 + consent |
| `grants` | capability token / grant 表 |
| `tasks` / `requests` | `tasks` 表 + 反向通道 |
| `collab_send` 唤醒 | `task.assign` + 会话流 |
| guard/sandbox | 服务端 ACL + 任务级令牌 |

新增插件配置：

```yaml
- id: dsh-collab-sessions
  config:
    registry:
      mode: remote            # local | remote
      url: https://registry.example.com
      orgId: org-quant
      auth: oidc              # oidc | token
    data:
      mode: remote            # local | remote
      gatewayUrl: https://data.example.com
      backend: s3             # s3 | webdav | git
```

新增工具（或复用现有工具加 `remote` 传输层）：

```text
collab_registry_register / heartbeat / discover
collab_registry_offer / accept / task / cancel
collab_data_remote_manifest / pull / push
```

### 4.8 失效与一致性

- lease TTL（如 60s），过期即 offline；
- 同一 sessionId 重复注册 → 旧连接踢下线（fencing token）；
- 离线任务 TTL + 幂等键；
- 事件日志用于审计与补偿。

### 4.9 安全威胁

| 威胁 | 对策 |
|---|---|
| 冒充会话 | OIDC + session token + mTLS |
| 重放注册/任务 | nonce + 时间窗 + 幂等键 |
| 元数据提示注入 | 结构化字段 + 长度/字符限制 + 不进入系统提示 |
| 任务越权 | capability token 限定动作/数据/时限 |
| 数据外泄 | 预签名 URL 短时效 + 下载审计 |
| 恶意 supervisor | 组织策略 + 审计 + 配额 |

## 5. 远程数据共享

### 5.1 目标与边界

- 保持现有数据集语义：`major / round`、审计、`manifest`、sha256、`archiveRetention`；
- 组织边界内共享；可扩展到跨组织只读；
- 后端可插拔：S3/OSS、WebDAV/网盘、GitHub/GitLab。

### 5.2 存储抽象

```ts
interface BlobStore {
  put(key: string, body: Readable, opts: { sha256?: string; contentType?: string }): Promise<{ etag: string }>
  get(key: string, range?: { start: number; end: number }): Promise<Readable>
  head(key: string): Promise<{ size: number; etag: string } | undefined>
  list(prefix: string): AsyncIterable<{ key: string; size: number }>
  delete(key: string): Promise<void>
}

interface MetadataStore {
  get(dataset: string): Promise<DatasetMeta | undefined>
  casUpdate(dataset: string, expectedEtag: string | null, mutate: (meta: DatasetMeta) => DatasetMeta): Promise<{ etag: string }>
}
```

- **blob 内容寻址**：`blobs/<sha256>`，不可变；
- **manifest 不可变**：`datasets/<org>/<name>/rounds/<id>/manifest.json`；
- **元数据指针**：`datasets/<org>/<name>/meta.json`，用 CAS（ETag/If-Match 或 DB 事务）更新。

### 5.3 版本与原子性

1. writer 上传 blob（预签名 PUT，客户端算 sha256）；
2. 提交轮次：写 manifest（文件列表 + sha256 + size）；
3. `submit`：CAS 更新 meta 的 round 状态；
4. `approve`：CAS 更新 `currentVersion`，归档轮次；
5. 所有更新以 `etag` 做乐观并发，冲突返回 409。

### 5.4 上传/下载流程

- 客户端向 Gateway 申请预签名 URL；
- 大文件分片（multipart）+ 断点续传；
- 下载后按 manifest 逐文件校验 sha256；
- 可选：manifest 由 owner 用 Ed25519 签名，消费方验签。

### 5.5 权限与共享

- 数据集 ACL：`owner`、`writer`、`auditors[]`、`sharedWith[]`、`orgRead`；
- 共享给其他 supervisor 的 worker：只读 `currentVersion`（与本地语义一致）；
- 过程数据（轮次、compare、verify）仅 owner/writer/auditor；
- 预签名 URL 绑定 `dataset + version + 有效期`；
- 所有下载写审计事件。

### 5.6 审计与完整性

- 审计证据与轮次一起上传，不可变；
- `collab_data_verify` 在远端重新拉取并校验 sha256；
- manifest 签名可选；签名公钥在注册中心登记。

### 5.7 一致性、离线与缓存

- 对象存储最终一致；元数据用 DB/CAS 保证线性化；
- 本地镜像缓存（读穿/写回），离线可读已缓存版本；
- 上传队列：失败重试、幂等、断点续传；
- 冲突策略：`409` + 客户端重放（重新读取 meta → 合并 → CAS）。

### 5.8 与本地 `DataStore` 的映射

- 抽出 `DataStore` 接口（当前类方法即接口）；
- `LocalDataStore`（现状）与 `RemoteDataStore`（HTTP + 预签名）；
- 工具层无感知切换，配置 `data.mode`。

### 5.9 后端对比

| 后端 | CAS/原子更新 | 大文件 | 成本 | 运维 | 适配建议 |
|---|---|---|---|---|---|
| S3 / OSS | 条件写/DB 指针（视实现） | 分片、强 | 低 | 托管 | **首选** |
| WebDAV / 网盘 | 弱（ETag 视实现） | 一般 | 企业已有 | 中 | P2，需 DB 指针 |
| GitHub / GitLab | ref CAS（force-with-lease） | LFS/Release 资产 | 低 | 低 | 适合小数据/代码；大数据不推荐 |

## 6. 端到端安全

- 组织 IdP 统一登录；最小权限 token；
- 传输 mTLS/TLS；
- 静态加密（KMS）；可选客户端加密（E2E，注册中心只存密文）；
- 密钥轮换与吊销；
- 审计：注册、offer、任务、数据访问、发布全部落事件；
- 供应链：插件签名、依赖锁定。

## 7. 部署形态

1. **自托管**：Registry（Go/Node 单二进制）+ Postgres + Redis/NATS + S3/OSS；Helm/K8s。
2. **Serverless**：API Gateway + Lambda + DynamoDB + S3（适合小团队）。
3. **内网/离线**：Registry + NAS/WebDAV；无公网依赖。
4. **GitOps 注册（可选）**：用 Git 仓库做“注册清单”，PR 审批即注册；简单但非实时，适合低频协作。
5. **原生 Node（当前推荐先落地）**：Registry 进程 + SQLite（单机）或
   PostgreSQL + Redis（多机），systemd/launchd 守护，Caddy/Nginx 提供 TLS；
   不依赖容器。见 [registry-deployment.md](registry-deployment.md)。

## 8. 分阶段落地

### P0 调研（2–3 周）

- OIDC 接入与 session token 原型；
- 反向通道（WSS）最小 demo；
- S3/OSS 预签名 + CAS 指针验证；
- 威胁模型与合规评审。

### P1 MVP（6–8 周）

- 注册/心跳/发现/offer/accept；
- 落地控制面边界与消息大小上限（ADR-0009）；
- supervisor 任务下发（反向通道 + 离线队列 + 幂等）；
- 远程数据：S3/OSS 后端、manifest、上传/下载、ACL；
- 插件 `registry.mode=remote` 与 `data.mode=remote`；
- 审计事件与最小管理页。

### P2（4–6 周）

- WebDAV/网盘适配；
- 本地缓存与离线；
- manifest 签名；
- 数据集共享 UI。

### P3

- 跨组织联邦；
- E2E 加密；
- HA、配额、SLA、计费。

## 9. 关键决策与开放问题

1. **身份粒度**：per-session token 还是 per-agent key？多设备如何绑定？
2. **注册中心形态**：自建服务 vs GitOps 清单 vs 复用 Consul/NATS？
3. **调度语义**：任务（结构化）还是消息（对话）？长任务如何检查点/取消？
4. **数据重力**：拉取到 agent 主机 vs 在数据旁执行？是否需要“数据侧 executor”？
5. **跨组织**：信任锚、数据出境、审计归属。
6. **E2E 加密**：注册中心不可见内容时，如何做去重/配额/病毒扫描？
7. **成本**：对象存储流量、注册中心托管成本。

已定（ADR-0009）：

- registry 只做控制面，不转发聊天或内容；
- 远程协同以结构化任务为主，不把对话消息作为远程一等语义；
- 控制消息设大小上限，内容走数据面。

## 10. 风险

- 注册中心成为单点与攻击面（需 HA、限流、审计）；
- 用户机器凭据泄露；
- 远端元数据注入 prompt（结构化 + 白名单）；
- 对象存储与元数据不一致（CAS + 补偿任务）；
- 大文件传输成本与失败重试；
- 组织策略/合规（数据出境、留存）。

## 11. 建议的最小切入

先做**只读远程数据 + 会话发现**，不做任务下发：

1. 会话注册/心跳/发现；
2. 数据集发布到 S3/OSS，消费方按 manifest 拉取；
3. 权限沿用现有 owner/writer/auditor/shared 语义；
4. 验证通过后再做 supervisor 远程调度。

这样风险最低，也能先解决“跨机器共享数据”的核心诉求。

## 12. 附：用 GitOps 清单做注册中心

### 12.1 先给结论

- **注册**：可以。PR + CI 校验 + 合并即注册，声明式、可审计、天然有审批。
- **订阅**：Git 本身只能做**轮询式订阅**（fetch/ETag）；实时订阅与任务唤醒需要 webhook 或一个轻量 relay。
- **在线状态（presence）与任务下发**：不适合写 Git（每次心跳一个 commit 不现实），应交给 relay/presence 服务。

因此 GitOps 适合做**声明层**（agent 能力、offer、数据共享 ACL），不适合单独做**运行时控制面**。

### 12.2 仓库结构

```text
collab-registry/
  org.yaml
  agents/
    agent-7f3c.yaml
  datasets/
    quant-sales/
      shares.yaml
  policies/
    capabilities.yaml
  .github/workflows/validate.yml
  .github/workflows/publish-index.yml
```

### 12.3 清单示例

```yaml
# agents/agent-7f3c.yaml
apiVersion: collab/v1
kind: Agent
metadata:
  org: org-quant
  owner: user-a@example.com
  name: quant-researcher
spec:
  preset: collab
  capabilities:
    - name: data.produce
      version: "1"
    - name: tool.python
      version: "1"
  labels:
    team: quant
  transport:
    mode: reverse-ws
    endpoint: wss://relay.example.com/v1/stream
  consent:
    acceptOffersFrom:
      - org-quant/supervisor-quant
```

```yaml
# datasets/quant-sales/shares.yaml
apiVersion: collab/v1
kind: DatasetShare
metadata:
  org: org-quant
  dataset: quant-sales
spec:
  owner: user-a@example.com
  sharedWith:
    - org-quant/supervisor-risk
  scope: currentVersionOnly
```

### 12.4 注册流程

1. 用户提 PR 新增/修改 `agents/*.yaml` 或 `datasets/*/shares.yaml`；
2. CI 校验：
   - JSON Schema；
   - `agentId` 唯一、org 存在；
   - capability 在 `policies/capabilities.yaml` 白名单内；
   - 不含密钥/敏感信息；
   - CODEOWNERS 审批（团队负责人 / supervisor）；
3. 合并即注册；
4. `publish-index.yml` 生成 `index.json`，发布到 GitHub Pages / Release 资产。

### 12.5 订阅方式

| 方式 | 实时性 | 实现 | 适用 |
|---|---|---|---|
| 轮询 | 30–60s | 客户端定时拉 `index.json`，带 `ETag` | 发现能力、低频调度 |
| Webhook 通知 | 秒级 | GitHub/GitLab webhook → IM/relay | 变更通知 |
| Relay | 毫秒–秒 | GitOps 同步 + WebSocket presence | 任务下发、唤醒 |

- **轮询**：`GET index.json` + `If-None-Match`，成本低，不需要服务。
- **Webhook**：合并后触发通知；只解决“知道变了”，不解决“谁在线”。
- **Relay**：会话建立 WSS 长连接并心跳；relay 从 GitOps 同步白名单，任务经 relay 下发。这就是“GitOps 管声明 + Relay 管运行时”的混合模式。

### 12.6 身份与密钥

- Git 只存公开元数据（能力、endpoint、公钥），**不存 token**；
- 运行时令牌通过 OIDC（如 GitHub Actions OIDC / 组织 IdP）换取短时凭证；
- 提交签名（GPG/Sigstore）可选，增强审计。

### 12.7 三种形态对比

| 维度 | 纯 GitOps | GitOps + Relay | 全服务 |
|---|---|---|---|
| 注册 | PR + 审批 | PR + 审批 | API |
| 发现 | 轮询秒–分钟 | 秒级 | 毫秒 |
| 在线状态 | ❌ | ✅ | ✅ |
| 任务下发/唤醒 | ❌ | ✅ | ✅ |
| 审计 | 最强（Git 历史） | 强 | 强 |
| 运维成本 | 最低 | 低 | 中 |
| 离线/内网 | 最好 | 中 | 中 |

### 12.8 最小可用

```text
GitOps 仓库（agents / shares）
  + CI 生成 index.json 到 Pages
  + 客户端 ETag 轮询
  + 可选 relay 做 presence/任务
```

先不做实时唤醒，先解决“组织内可发现、可审计地注册”；需要调度时再加 relay。

## 13. 开源实践调研

### 13.1 代表性项目

| 项目 | 定位 | 关键做法 | 可借鉴点 |
|---|---|---|---|
| [MCP Registry](https://github.com/modelcontextprotocol/registry) | MCP Server 目录 | `server.json` 描述符；`mcp-publisher` CLI；GitHub OAuth/OIDC、DNS/HTTP 命名空间验证；OSV 恶意扫描；API v0.1 冻结 | 发布 CLI、命名空间所有权、不可变版本、API 版本化 |
| [agentregistry](https://github.com/agentregistry-dev/agentregistry) | CNCF 生态的统一目录 | agents / MCP servers / skills / prompts / plugins / models；`arctl` CLI + UI；审批与部署到 kagent | 多类制品统一编目、审批工作流、目录到运行时 |
| [AGNTCY Directory](https://github.com/agntcy/dir) | Linux Foundation 分布式目录 | OASF schema；能力 taxonomy；内容寻址 + DHT；签名/可验证声明；gRPC + SDK | 标准 schema、签名记录、跨组织联邦 |
| [oo-a2a-registry](https://pypi.org/project/oo-a2a-registry/) | A2A 心跳注册实现 | `.well-known/agent(-card).json`；心跳 `202 + Retry-After`；回抓验证；超时剔除 | well-known 描述符、lease、在线列表、陈旧剔除 |
| [NANDA](https://dl.acm.org/doi/pdf/10.1145/3774905.3793921) | 研究/规范 | registry / identity / resolution 分层；DNS 风格索引 | 身份、解析、发现分层 |
| [A2A Agent Card](https://a2a-protocol.org/) | Agent 描述规范 | Agent Card JSON：name/url/version/capabilities/skills/security | 直接复用为能力描述格式 |
| [DNS-SD for A2A](https://datatracker.ietf.org/doc/draft-zhao-a2a-dns-sd/00/) | 局域网发现 | DNS PTR + Agent Card 拉取 | 内网/离线发现 |
| [observal](https://pypi.org/project/observal-cli/1.1.1/) | 自托管 coding agent 注册 | YAML 包 + 安装、可观测 | “Docker Hub for agents” 的包模型 |

### 13.2 共性最佳实践

| 实践 | 代表 | 对 DSH 的含义 |
|---|---|---|
| 标准描述符 + JSON Schema | A2A Card、OASF、server.json | 不自造能力格式 |
| 命名空间所有权验证 | MCP Registry | `org/user/agent` 需可证明归属 |
| 不可变版本 + 内容寻址 | AGNTCY、MCP Registry | 注册记录按 hash 寻址 |
| 签名/可验证声明 | AGNTCY | 记录 Ed25519 签名，消费方验签 |
| 心跳 + TTL + 剔除 | A2A registry | presence 必须 lease |
| catalog / presence 分离 | A2A、NANDA | 持久目录与在线状态分开 |
| 发布 CLI + 审批 | MCP Registry、agentregistry | CLI/PR + CI 校验 |
| 能力 taxonomy / 语义搜索 | AGNTCY、agentregistry | 能力分层，便于匹配 |
| 安全扫描/治理 | MCP Registry（OSV）、agentregistry | 发布前检查 |
| 分布式/联邦 | AGNTCY DHT、NANDA | 跨组织不用单点目录 |

### 13.3 对 DSH 方案的映射

```text
Catalog（持久）:    org / agent / capability / ACL / 数据共享清单
                     → PostgreSQL 或 GitOps 清单
Presence（短期）:   session 心跳 / 在线列表 / 任务通道
                     → 反向 WSS + lease，参考 A2A registry
身份:               org IdP（OIDC）+ 命名空间验证（GitHub OIDC / DNS）
描述:               A2A Agent Card（或 OASF），不自造 schema
发布:               collab-registry publish CLI + CI 校验 + 审批
联邦:               P2 再接 OASF / AGNTCY DHT
```

### 13.4 A2A Agent Card ↔ DSH 字段映射

| DSH 字段 | A2A Agent Card | 说明 |
|---|---|---|
| `orgId` | `provider.organization` + 命名空间 | 组织归属 |
| `agentId` | `name` + `url`（registry key） | A2A 用 `effective_url` 作规范键 |
| `sessionId` | 不放入 Card | 运行时 presence，走心跳 |
| `preset` | `extensions.preset` 或 `skills[].tags` | 自定义扩展 |
| `capabilities[]` | `skills[]`（id/name/tags） | 能力名映射 skill id |
| `labels` | `skills[].tags` / `extensions` | 便于发现 |
| `transport.endpoint` | `url` 或 `supportedInterfaces[].url` | A2A v1.0 用 `supportedInterfaces` |
| `auth` | `securitySchemes` | OAuth2/OIDC |
| `consent.acceptOffersFrom` | 外部 ACL / grant 表 | Card 不承载授权 |
| `leaseSeconds` | 不放入 Card | presence 层 |
| 数据产品 | `skills[]` 或 OASF record 扩展 | 数据集/版本引用 |

### 13.5 推荐落地组合

```text
MVP:
  A2A Agent Card 描述符
  + 心跳注册/剔除（A2A registry 模式）
  + MCP Registry 式命名空间验证与发布 CLI
  + PostgreSQL catalog（或 GitOps 清单）
  + 数据面 S3/OSS

P2:
  OASF / AGNTCY Directory 做跨组织联邦与语义发现
```

## 14. 决策清单

按“身份/信任 → 运行时 → 数据面 → 运营”分组。每条决策最终以 ADR 记录（见 `docs/adr/`）。

### 14.1 身份、信任与治理

| 决策 | 选项 | 建议 |
|---|---|---|
| 授权模型 | 用户直授 / supervisor 代授 / 双向 consent | 双向 consent |
| 委派边界 | 可代表用户调度 / 仅已同意会话 | 仅已同意 + 任务级令牌 |
| 可见性范围 | 全组织 / 团队 / 私有 | 默认团队，org 可选 |
| 注册审批 | 自助 / 管理员 / 策略引擎 | MVP 自助 + 命名空间验证 |
| 密钥生命周期 | per-session / per-agent / 用户托管 | per-agent 公钥 + 短时 session token |
| 跨组织信任 | 不开放 / 白名单 / 联邦 | P2 白名单，再联邦 |
| 数据共享同意 | owner 单方 / 双方 / 管理员 | owner 共享 + 接收方确认 |

### 14.2 运行时与调度

| 决策 | 选项 | 建议 |
|---|---|---|
| 传输 | 直连 / 反向 WSS / gRPC / 轮询 | 反向 WSS + 轮询兜底 |
| presence | 心跳 / 长连接 / 混合 | 60s lease + 长连接 |
| 任务语义 | 结构化任务 / 对话 | 结构化任务 + 结果引用 |
| 投递保证 | at-most-once / at-least-once / exactly-once | at-least-once + 幂等键 |
| 长任务 | 一次性 / 检查点 / 流式进度 | 检查点 + 进度事件 |
| 取消/超时 | 无 / 协作式 / 强制 | 协作式 + 超时事件 |
| 离线队列 | 不排队 / TTL / 持久 | TTL + 死信 |
| 公平性 | FIFO / 优先级 / 配额 | 每 org 配额 + 优先级 |
| 人工介入 | 全自动 / 任务审批 / 数据审批 | 高风险动作审批 |
| 工具版本 | 不协商 / 能力 / 精确 | 能力 + 版本区间 |

### 14.3 数据面

| 决策 | 选项 | 建议 |
|---|---|---|
| 元数据存储 | 对象 CAS / 关系库 | 关系库 + 对象 CAS |
| 冲突策略 | 最后写入 / 乐观锁 / 悲观锁 | 乐观锁（ETag） |
| blob 寻址 | 路径 / 内容 hash | 内容 hash |
| 存储后端 | S3/OSS / WebDAV / Git | S3/OSS，WebDAV P2 |
| 数据驻留 | 单区域 / 多区域 / BYOB | BYOB 可选 |
| 保留/删除 | 永久 / 按版本 / TTL | `archiveRetention` + 删除审批 |
| 加密 | 传输 / 静态 / E2E | 传输 + 静态；E2E 可选 |
| 密钥管理 | 平台 KMS / 客户 KMS / 客户端 | 平台 KMS，E2E 客户端 |
| 签名 | 不签 / manifest / 记录 | manifest Ed25519 |
| 缓存 | 无 / 读穿 / 预取 | 读穿 + LRU |
| 大文件 | 整文件 / 分片 / 流式 | 分片 + 断点续传 |
| 扫描/DLP | 无 / 服务端 / 客户端 | E2E 时客户端 |

### 14.4 运营与演进

| 决策 | 选项 | 建议 |
|---|---|---|
| 多租户 | 单实例多 org / 每 org 独立 | 单实例 + 行级隔离 |
| HA | 单点 / 主备 / 多活 | 主备 + 无状态 API |
| 离线/内网 | 不支持 / 本地部署 / 双模 | 本地部署 |
| API 版本 | 无 / URL / header | `/v1` + 弃用策略 |
| DSH/插件版本 | 不检查 / 最低 / 精确 | 最低 + 能力协商 |
| 审计事件 | 无 / 基础 / 防篡改 | 追加写 + 哈希链 |
| 可观测 | 日志 / 指标 / 追踪 | 指标 + 结构化日志 |
| 配额/计费 | 无 / 配额 / 计量 | 配额先行 |
| 数据迁移 | 无 / 导入导出 / 双写 | 导出/导入 |
| 测试 | 单测 / 混沌 / 演练 | 断网/重复/分区 |

### 14.5 决策耦合

```text
per-session token  → 需要短时签发服务
per-agent key      → 需要密钥托管/轮换

E2E 加密           → 注册中心不能做内容扫描/DLP
                   → 需要客户端侧策略与密钥管理

数据侧执行         → 调度要携带代码/环境/依赖
                   → 数据重力反转

GitOps 清单        → presence/任务必须另设 relay
                   → 实时性受合并延迟限制

跨组织联邦         → 身份映射 + 信任锚 + 数据出境
                   → 审计归属与责任边界
```

### 14.6 P0 决策集（先定这 8 个）

1. 身份：per-agent 公钥 + 短时 session token；
2. 信任：双向 consent + 任务级 capability token；
3. catalog/presence 分离；
4. 传输：反向 WSS + 轮询兜底；
5. 任务：结构化 + 幂等 + 检查点；
6. 数据一致性：关系库指针 + 内容寻址 + 乐观锁；
7. 治理：命名空间验证 + 注册审批 + 审计事件；
8. 加密：传输 + 静态，E2E 后置。

**可后置**：跨组织联邦、计费、E2E、Windows 沙箱、多活。

### 14.7 ADR 约定

- 目录：`docs/adr/`
- 命名：`NNNN-<slug>.md`
- 状态：`proposed | accepted | superseded | rejected`
- 模板：`docs/adr/0000-template.md`
- 每个 P0 决策一条 ADR，实现前先落 `accepted`。

## 15. 注册中心形态与客户端生命周期

### 15.1 三种形态

| 形态 | 启动方式 | 作用域 | 持久化 | 多用户 | NAT | HA | 适用 |
|---|---|---|---|---|---|---|---|
| **本地文件 registry** | 无进程，插件读写 `registry.json` | 单机 | 文件 | ❌ | — | — | 现状、单机协作 |
| **embedded（dev-only）** | 插件进程内起 HTTP/SQLite | 单机 | SQLite | ❌ | — | — | 本地开发、演示 |
| **standalone service** | 独立进程/容器 | 组织/团队 | PostgreSQL | ✅ | ✅ | ✅ | 生产 |

- 本地文件 registry：无网络、无心跳，注册信息随文件更新；
- embedded：`registry.mode=embedded`，仅开发用，不能作为组织拓扑；
- standalone：spike 已实现 HTTP + 心跳 + WSS + SQLite，生产替换为 PostgreSQL + Redis/NATS。

### 15.2 生产拓扑

```text
┌─────────────┐   HTTPS    ┌─────────────────────────────┐
│ DSH Session │ ─────────▶ │ Registry Service (stateless) │
│ (agent host)│ ◀─ WSS ─── │  + PostgreSQL (catalog)      │
└──────┬──────┘            │  + Redis/NATS (presence)     │
       │                   └──────────────┬──────────────┘
       │ presigned PUT/GET                │
       ▼                                  ▼
┌─────────────────────────────────────────────────────────┐
│ Object Storage (S3/OSS/WebDAV)                          │
└─────────────────────────────────────────────────────────┘
```

要点：

- registry 独立部署，7×24 在线；
- 客户端只连接，不启动 registry；
- 多副本 + 无状态 API；presence 走 Redis/NATS；
- 反向 WSS 由 relay 承载，穿透 NAT；
- 数据面与注册中心分离。

### 15.3 客户端生命周期

```text
启动
  → 读取配置 registry.url / orgId / token
  → POST /v1/sessions 注册（拿 sessionToken）
  → 定时 heartbeat（202 + Retry-After）
  → 建立 WSS /v1/stream（hello → welcome）
  → 接收 task.assign / 回传 task.result
  → 退出 DELETE /v1/sessions
断线：指数退避重连；无法长连接则轮询
```

### 15.4 为什么生产不能随客户端启动

1. **多用户共享**：注册中心服务整个组织，不能每用户各起一个；
2. **可达性**：用户机器在 NAT 后，其他 supervisor 无法连到“你机器上的注册中心”；
3. **presence/任务路由**：需要 7×24 在线、HA、持久化；
4. **数据面**：对象存储/元数据库是共享资源；
5. **审计**：注册、offer、任务事件要集中留存。

### 15.5 建议

- **生产**：独立部署 registry service；客户端只连接；
- **开发**：`spike/registry` 本地 `npm start`，插件配置 `registry.url=http://127.0.0.1:8787`；
- **单机**：保留本地文件 registry，或提供 embedded 模式，不作为组织级拓扑。
