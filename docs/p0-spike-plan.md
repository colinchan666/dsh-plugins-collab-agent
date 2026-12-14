# P0 Spike 可执行计划：A2A 描述符 + 心跳注册中心 + 发布 CLI

> 目标：用 2 周验证 3 个核心假设，不追求生产可用。

## 1. 目标

1. **描述符**：DSH 会话能用 A2A Agent Card 表达，且不丢关键信息（能力、传输、认证、组织归属）；
2. **注册中心**：心跳 + lease + 陈旧剔除足以支撑“在线会话发现”；
3. **发布**：CLI + 命名空间验证 + 审批可以替代“手写注册表”。

## 2. 非目标

- 任务下发、反向 WSS 调度（stretch 见 §4）；
- 数据面（S3/OSS）、E2E、联邦、HA、UI、计费。

## 3. 要回答的问题（Go/No-Go）

| # | 问题 | 判定 |
|---|---|---|
| Q1 | Agent Card 能否覆盖 DSH 能力/传输/认证，扩展字段是否 ≤ 2 个？ | 能 → 采用；否则评估 OASF |
| Q2 | 60s lease + 3× 剔除是否满足 supervisor 发现需求？ | 能 → 采用 |
| Q3 | 命名空间验证用 GitHub OIDC 还是 DNS/HTTP challenge？ | 选一个主方案 |
| Q4 | CLI 能否在 CI（GitHub Actions）里无交互发布？ | 能 → 采用 |
| Q5 | 反向通道在企业代理后是否可用？ | 不能 → 依赖轮询/relay |
| Q6 | Card 拉取失败（agent 不可达）时的 UX 是否可接受？ | 能 → 采用“待验证”状态 |

**Kill criteria**：若 Q1 需要 > 2 个自定义扩展且 OASF 更合适，则重评描述符；若 Q3 验证 UX 过重，则退化为 org 管理员审批。

## 4. 范围

### Spike A（必做）

- A2A Agent Card 映射；
- HTTP 注册中心：register / heartbeat / discover / evict；
- CLI publish；
- 命名空间验证（GitHub OIDC 或 DNS/HTTP）。

### Spike B（stretch）

- 反向 WSS 心跳；
- 最小任务 echo（不下发真实任务）。

## 5. 产物

```text
spike/
  registry/        # Node 服务（Fastify 或 node:http）
  cli/             # collab-registry publish/list/verify
  fixtures/        # 样例 agent card / manifest
docs/p0-report.md  # 结论、数据、ADR 更新建议
```

## 6. 技术选型

- Node 22（与插件同栈），`node:http` 或 Fastify；
- 存储：SQLite（`node:sqlite`）或 JSON 文件（spike 足够）；
- 描述符：A2A Agent Card v1.0 JSON；
- 清单：YAML（`yaml` 包）或 JSON；
- 本地 TLS：mkcert（可选）；
- 测试：`node:test` + 契约测试。

## 7. 描述符映射

```json
{
  "protocolVersion": "1.0",
  "name": "quant-researcher",
  "description": "Quant data producer",
  "version": "1.0.0",
  "provider": { "organization": "org-quant", "url": "https://quant.example.com" },
  "supportedInterfaces": [
    { "url": "wss://relay.example.com/v1/stream", "protocolBinding": "json-rpc/2.0", "protocolVersion": "1.0" }
  ],
  "capabilities": { "streaming": true, "pushNotifications": true },
  "skills": [
    { "id": "data.produce", "name": "Data produce", "description": "Publish dataset rounds", "tags": ["quant", "dataset"] }
  ],
  "securitySchemes": { "oidc": { "type": "openIdConnect", "openIdConnectUrl": "https://idp.example.com/.well-known/openid-configuration" } },
  "extensions": {
    "org": "org-quant",
    "labels": { "team": "quant" },
    "preset": "collab"
  }
}
```

- `extensions` 控制在 2 个以内（org/labels/preset 合并为一个对象）；
- `sessionId`、`lease` 不进 Card（走 presence）；
- 数据产品用 `skills[].tags` 或后续 OASF 扩展。

## 8. Registry API

```text
POST   /v1/sessions                  注册（返回 session token）
POST   /v1/sessions/{id}/heartbeat   续约，202 + Retry-After
DELETE /v1/sessions/{id}             注销
GET    /v1/sessions?skill=&label=    发现（仅 available）
GET    /.well-known/agents           A2A v1.0 卡片列表
```

- 注册时回抓 `/.well-known/agent-card.json` 验证可达性；
- 重复 `sessionId` → fencing：旧 token 失效，返回 409；
- 错误码：`400` schema、`401` token、`403` 命名空间、`409` 冲突、`422` 验证失败。

## 9. Lease 与剔除

- `leaseSeconds` 默认 60；
- 心跳返回 `202` + `Retry-After: 60`；
- 超过 `3 × interval` 无心跳 → `offline` 并剔除；
- 后台 sweep 每 10s 一次；
- fencing token 防重复注册。

## 10. CLI

```bash
collab-registry publish agents/quant.yaml --registry https://registry.example.com
collab-registry list --skill data.produce
collab-registry verify agents/quant.yaml
```

- manifest 含 `org`、`agent`、`publicKey`、`card`、`namespaceProof`；
- CI：`COLLAB_REGISTRY_TOKEN` 环境变量，无交互；
- 不打印 token/私钥。

## 11. 命名空间验证

两条路线各做 1 天：

1. **GitHub OIDC**：`github:<login>` 命名空间；CI 用 OIDC 换短期 token；
2. **DNS/HTTP challenge**：`_collab.<domain>` TXT 或 `https://<domain>/.well-known/collab-verify.txt`。

结论写入 Q3，决定主方案。

## 12. 验收标准

| ID | Given / When / Then |
|---|---|
| AC1 | 已验证命名空间 publish → 201；`GET /v1/sessions` 返回 `available` + card |
| AC2 | 心跳 → 202 + Retry-After；停止心跳 3× 间隔后被剔除 |
| AC3 | 按 `skill`/`label` 发现只返回匹配项 |
| AC4 | 命名空间不匹配 → 403 |
| AC5 | Card 回抓失败 → 422/待验证，不进入 available |
| AC6 | 重复 sessionId → 409，旧 token 失效 |
| AC7 | `/.well-known/agents` 返回 A2A v1.0 格式卡片 |
| AC8 | CLI 在 CI 无交互发布成功，日志无密钥 |
| AC9 | OpenAPI 契约测试通过 |
| AC10 | （stretch）WSS 连接 + 心跳 + echo 任务 |

## 13. 里程碑

| 天 | 任务 |
|---|---|
| D1–D2 | Card schema + 映射 + fixtures；Q1 结论 |
| D3–D5 | Registry API + lease/剔除 + 测试 |
| D6–D7 | CLI + 命名空间验证（两条路线） |
| D8–D9 | 验收测试 + 代理/弱网 | 
| D10 | `docs/p0-report.md` + ADR 更新 + Go/No-Go |

工作量：1 人约 10 个工作日；两人可并行 CLI 与 Registry。

## 14. 风险

| 风险 | 缓解 |
|---|---|
| A2A 规范变化 | 固定 v1.0 + 版本字段 |
| 代理拦截 WSS | 轮询兜底；relay 方案 |
| 命名空间验证 UX | 先 GitHub OIDC，DNS 作为企业选项 |
| Card 回抓 SSRF | 只允许 http/https + 私网黑名单 |
| 卡片内容注入 prompt | 结构化字段 + 长度限制 + 不直接进系统提示 |

## 15. 退出标准

- Q1–Q6 有明确结论；
- AC1–AC9 通过（AC10 可选）；
- `p0-report.md` 含数据与建议；
- 相关 ADR 更新为 `accepted` 或修订；
- 给出 P1（MVP）范围与工作量。

## 16. 后续（P1）

- 反向 WSS 任务通道；
- 远程数据面（S3/OSS + manifest）；
- ACL/consent；
- 组织 IdP 接入；
- 最小管理页。
