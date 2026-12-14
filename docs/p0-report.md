# P0 Spike 报告：A2A 描述符 + 心跳注册中心 + 发布 CLI

> 结论：**Go（有条件）**。核心链路可跑通，但反向通道在真实代理后、真实 GitHub OIDC、NAT 后的 Card 验证仍未验证，P1 必须先补这三项。

## 1. 范围与产物

```text
spike/registry/   HTTP 注册中心（心跳/发现/剔除/任务/WSS/SQLite）
spike/cli/        collab-registry publish/list/verify
spike/adapter/    DSH 工具形状适配器
spike/fixtures/   样例 agent card / card server / stream client
```

代码分支：`spike/p0-remote-registry`（未合并 main）。

## 2. 测试结果

| 套件 | 结果 |
|---|---|
| spike/registry | 30 / 30 pass |
| spike/adapter | 2 / 2 pass |
| CLI e2e（手动） | publish / list / verify / cardUrl 通过 |

覆盖：

- 注册、重复注册 409、replace fencing、心跳 202、删除、剔除；
- skill/label 发现、`/.well-known/agents`；
- 命名空间 token / OIDC / DNS / HTTP；
- Card 回抓失败 422；
- 反向 WSS：hello → welcome → task.assign → task.result；
- SQLite 重启恢复；
- 契约：状态码与错误信封。

**未做**：负载/浸泡测试、企业 HTTP 代理（CONNECT/101）、真实 GitHub Actions、HA、多租户压测。

## 3. Q1–Q6 结论

| # | 问题 | 证据 | 结论 | 置信度 |
|---|---|---|---|---|
| Q1 | Agent Card 能否覆盖能力/传输/认证？ | `fixtures/agent.json` 用 `skills`、`supportedInterfaces`、`securitySchemes`，仅 1 个 `extensions` 对象（org/labels/preset） | **能**，扩展 ≤2；数据产品目前放 `skills[].tags`，语义偏弱 | 高（发现）/ 中（数据产品） |
| Q2 | 60s lease + 3× 剔除是否够用？ | store/server 测试用 1s lease + 2× 验证剔除；发现过滤 stale | **够用**；建议 30s 心跳、3×、`Retry-After` 自适应 | 高 |
| Q3 | 命名空间用 OIDC 还是 DNS？ | token/OIDC/DNS/HTTP 全部实现；OIDC 已用本地 HTTP JWKS issuer 做全链路验证，并附 GitHub Actions 工作流模板 | **CI 用 GitHub OIDC，企业域名用 DNS**；token 仅开发 | 中（未在真实 Actions 运行） |
| Q4 | CLI 能否在 CI 无交互发布？ | publish/list/verify 可用；`COLLAB_OIDC_TOKEN` 自动填充；未打印密钥 | **能**；需补 token 刷新与 401 重试 | 高（单次）/ 中（长任务） |
| Q5 | 反向通道在代理后是否可用？ | 本地 WSS 通过；TLS 终止代理（openssl 自签）WSS 握手通过；已实现轮询兜底 | **TLS 场景通过，企业 HTTP 代理/101 拦截未测** | 中 |
| Q6 | Card 回抓失败的 UX 是否可接受？ | 不可达返回 422，不进入 available | **可接受**；但 NAT 后 agent 无入站 Card，需要“内联 Card + 签名”或 registry 缓存 | 中 |

## 4. 已验证 / 未验证的 ADR

| ADR | 状态 | 说明 |
|---|---|---|
| 0001 身份（per-agent key + session token） | ⚠️ 部分 | 只实现 session token；agent 公钥/验签未做 |
| 0002 双向 consent + capability token | ❌ 未验证 | spike 无 consent/token 签发 |
| 0003 catalog/presence 分离 | ⚠️ 部分 | catalog 在 SQLite，presence 在内存；未分服务 |
| 0004 反向 WSS | ⚠️ 部分 | 本地通过；代理/TLS 未验证 |
| 0005 任务幂等 + 检查点 | ❌ 未验证 | 仅 echo；无幂等/检查点/取消 |
| 0006 数据一致性 | ❌ 不涉及 | 数据面在 P1 |
| 0007 治理（命名空间/审计） | ⚠️ 部分 | 命名空间验证有；审计/审批未做 |
| 0008 加密 | ❌ 不涉及 | 无 TLS/E2E |

## 5. 风险与未验证项

1. **企业代理**：101 Upgrade 被拦、缓冲、空闲超时；
2. **NAT 后的 Card**：agent 无法被注册中心回抓；
3. **真实 GitHub OIDC**：audience、token 获取、claim 结构；
4. **HA**：内存 presence、单进程 SQLite；
5. **安全**：SSRF（card 回抓）、重放、限流、token 轮换；
6. **规模**：未做并发/心跳风暴测试。

## 6. Go/No-Go

**Go（有条件）**，进入 P1 前必须完成：

1. 真实网络验证反向 WSS（代理/TLS 终止/弱网），保留轮询兜底；
2. 在 GitHub Actions 跑一次真实 OIDC；
3. 明确 NAT 后 Card 策略（内联 + 签名，或 registry 代理）；
4. presence 换 Redis/NATS，catalog 换 PostgreSQL；
5. 加 SSRF 防护（私网黑名单、超时、大小限制）与限流。

**No-Go 触发条件**：

- 代理环境 WSS 不可用且轮询延迟不可接受；
- 真实 OIDC 的 UX/权限无法接受；
- Card 表达数据产品需要 >2 个扩展且 OASF 也不合适。

## 7. P1（MVP）建议范围

- Registry：PostgreSQL + Redis/NATS、多副本、命名空间验证、offer/consent、任务队列；
- Transport：反向 WSS + 轮询兜底 + 重连/退避；
- CLI：publish/list/verify + OIDC；
- Adapter：6 个工具接入插件；
- 数据面：P1 只做 manifest 拉取，不做上传；
- 观测：指标 + 结构化审计事件。

预估：6–8 周（1–2 人）。

## 8. P1a 进展（2026-12-09）

- 轮询兜底：`GET /v1/sessions/{id}/tasks/next`、`POST /v1/tasks/{id}/result`，离线任务入队，WS 连接后 flush；
- TLS/WSS：openssl 自签 + TLS 终止代理验证通过；
- OIDC：本地 HTTP JWKS issuer 全链路验证通过；`.github/workflows/p0-registry-oidc.yml` 提供真实 Actions 模板；
- 仍未验证：企业 HTTP 代理、真实 Actions 运行、负载/HA。

## 9. P1b 进展（2026-12-09）

- 多副本 presence 抽象 + LocalBus 路由测试通过；
- PostgreSQL 16 / Redis 7 已在本机安装并验证（方案 C）；
- `PostgresStore` / `RedisBus` 实现，真实后端测试 35 / 35 pass；
- HTTP server 已接入 PG/Redis，并通过双副本 e2e；
- 共享离线队列（Redis List）与 owner TTL 故障转移已验证（40 / 40 pass）；
- 剩余：压测、任务 ack/重投。

## 10. P1c 进展（2026-12-09）

- 注册中心工具封装为 `registerRegistryTools`（6 个工具），插件接入原型通过；
- 数据面 gateway + client：manifest 拉取、sha256 校验、篡改/路径逃逸测试通过；
- 未做：正式插件配置、S3/OSS 预签名、ACL、大文件分片。

## 11. 建议下一步

1. P1a-remain：企业代理实测 + 真实 Actions OIDC；
2. P1b：PostgreSQL/Redis + HA；
3. P1c：插件接入 + 数据面 manifest。
