# P0 Spike：A2A 描述符 + 心跳注册中心 + 发布 CLI

零依赖 Node 22 原型，用于验证：

1. DSH 会话能否用 A2A Agent Card 表达；
2. 心跳 + lease + 陈旧剔除是否够用；
3. CLI + 命名空间验证能否替代手写注册表。

## 目录

```text
spike/
  registry/     # HTTP 注册中心（node:http + 内存/SQLite/Postgres store）
  cli/         # collab-registry publish/list/verify
  adapter/     # DSH 工具形状适配器（publish/list/heartbeat/task）
  plugin/      # 把 adapter 注册到 DSH ctx.tools
  data-gateway/# manifest + 文件下载（本地 DataStore）
  data-client/ # manifest 拉取 + sha256 校验
  fixtures/    # 样例 agent card / card server / OIDC issuer
```

## 运行

```bash
# 1. 启动注册中心（命名空间 token：org-quant=dev-quant）
cd spike/registry
NAMESPACE_TOKENS=org-quant=dev-quant npm start

# 2. 启动 card server（可选，用于 cardUrl 校验）
cd spike/fixtures
node serve-card.mjs

# 3. 发布
cd spike/cli
node bin/collab-registry.mjs publish ../fixtures/agent.json --show-token

# 4. 发现
node bin/collab-registry.mjs list --skill data.produce
```

## API

```text
GET    /health
POST   /v1/sessions                  注册（201）
POST   /v1/sessions/{id}/heartbeat   续约（202 + Retry-After）
DELETE /v1/sessions/{id}             注销
GET    /v1/sessions?skill=&label=    发现
GET    /.well-known/agents           A2A 卡片列表
POST   /v1/sessions/{id}/tasks       下发任务（202）
GET    /v1/tasks/{taskId}            查询结果
WS     /v1/stream                    反向通道
```

### 反向通道协议

```text
client → server  {"type":"hello","sessionId":"...","token":"..."}
server → client  {"type":"welcome","sessionId":"..."}
server → client  {"type":"task.assign","task":{"taskId":"...","kind":"echo"}}
client → server  {"type":"task.result","taskId":"...","ok":true}
```

示例客户端：

```bash
SESSION_ID=agent-quant-1 SESSION_TOKEN=<token> node spike/fixtures/stream-client.mjs
```

### 离线队列 / 轮询

无 WS 时任务进入队列：

```bash
# 下发（queued=true）
curl -X POST .../v1/sessions/s1/tasks -d '{"task":{"kind":"echo"}}'

# 轮询领取（204 表示暂无任务，带 Retry-After: 5）
curl -H "Authorization: Bearer <sessionToken>" .../v1/sessions/s1/tasks/next

# 回传结果
curl -X POST -H "Authorization: Bearer <sessionToken>" .../v1/tasks/<taskId>/result -d '{"ok":true}'
```

WS 连接后队列自动 flush。

### TLS / WSS

`test/tls.test.mjs` 用 openssl 自签证书 + TLS 终止代理验证 `wss://` 握手与 hello/welcome。
企业 HTTP 代理（CONNECT）与 101 拦截仍待真实网络验证。

### 本地 OIDC issuer

```bash
node spike/fixtures/oidc-issuer.mjs          # :8899
PRINT_TOKEN=1 OIDC_OWNER=acme node spike/fixtures/oidc-issuer.mjs
```

用于本地验证 JWKS + RS256 全链路。

### GitHub Actions

`.github/workflows/p0-registry-oidc.yml` 提供真实 OIDC 模板（`workflow_dispatch`，需要
`COLLAB_REGISTRY_URL` / `COLLAB_REGISTRY_TOKEN` secrets）。

## 验证方式

`proof.type` 支持：

| 类型 | 说明 | 示例 |
|---|---|---|
| `token` | 本地/CI 共享 token | `{ "type": "token", "value": "dev-quant" }` |
| `github-oidc` | GitHub Actions OIDC JWT | `{ "type": "github-oidc", "token": "<jwt>" }` |
| `dns` | 域名 TXT 记录 | `{ "type": "dns", "host": "_collab.example.com", "value": "collab-verify=abc" }` |
| `http` | 域名 HTTP 文件 | `{ "type": "http", "url": "https://example.com/...", "value": "abc" }` |

### GitHub OIDC

注册中心启动：

```bash
OIDC_ISSUER=https://token.actions.githubusercontent.com \
OIDC_AUDIENCE=collab-registry \
OIDC_JWKS_URL=https://token.actions.githubusercontent.com/.well-known/jwks \
NAMESPACE_TOKENS=org-quant=dev-quant npm start
```

GitHub Actions 取 token：

```bash
TOKEN=$(curl -s -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
  "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=collab-registry" | jq -r .value)
```

CLI 会读取 `COLLAB_OIDC_TOKEN` / `GITHUB_OIDC_TOKEN` 填充 `proof.token`，manifest 里不必落 token。

命名空间格式：`github:<owner>`，校验 `repository_owner`（或 `sub` 的 `repo:<owner>/...`）。

## 配置

| 环境变量 | 说明 |
|---|---|
| `PORT` | 注册中心端口，默认 8787 |
| `NAMESPACE_TOKENS` | `org=token,org2=token2` |
| `REGISTRY_TOKEN` | 可选的 `x-registry-token` |
| `OIDC_ISSUER` / `OIDC_AUDIENCE` / `OIDC_JWKS_URL` | GitHub OIDC 校验 |
| `DB_FILE` | SQLite 持久化文件，未设置则仅内存 |
| `COLLAB_REGISTRY` | CLI 目标地址 |
| `COLLAB_REGISTRY_TOKEN` | CLI 的 registry token |
| `COLLAB_OIDC_TOKEN` / `GITHUB_OIDC_TOKEN` | CLI 的 OIDC JWT |

## 验收对照

| AC | 覆盖点 |
|---|---|
| AC1 | `test/server.test.mjs` 注册 + 发现 |
| AC2 | 心跳 202 + 剔除 |
| AC3 | skill/label 过滤 |
| AC4 | 命名空间 403 |
| AC5 | card 回抓 422 |
| AC6 | 重复注册 409 + replace fencing |
| AC7 | `/.well-known/agents` |
| AC8 | CLI publish（手动） |
| AC9 | 契约由测试覆盖 |

## 契约

完整 API 契约见 [`registry/CONTRACT.md`](registry/CONTRACT.md)，由 `test/contract.test.mjs` 覆盖。

## 多副本（P1b）

- `src/presence.js`：`LocalBus` + `ReplicaPresence`，按 owner 做跨副本任务路由；
- `src/postgres-store.js` / `src/redis-bus.js`：真实 PostgreSQL / Redis 后端；
- `test/multi-replica.test.mjs`：两个副本共享 store/bus，任务从 A 路由到 B；
- `test/server-postgres-redis.test.mjs`：两个 HTTP server + 真实 PG/Redis 的端到端路由；
- `src/queue.js`：`MemoryQueue` / `RedisQueue`，跨副本离线队列；
- `test/failover.test.mjs`：owner TTL 过期后新副本接管。
- `schema.sql` / `docker-compose.yml`：PostgreSQL + Redis 拓扑。

真实后端测试（需本地 PG/Redis）：

```bash
COLLAB_PG_URL=postgres://cc@127.0.0.1:5432/collab \
COLLAB_REDIS_URL=redis://127.0.0.1:6379 \
npm test
```

## 说明

- 这是 spike：默认内存存储（可开 SQLite）、单进程、无 HA；
- 正式实现应替换为 PostgreSQL + Redis/NATS + 反向 WSS；
- 决策记录见 `docs/adr/`。


## 组件测试

```bash
cd spike/registry && npm test
cd spike/adapter && npm test
cd spike/plugin && npm test
cd spike/data-gateway && npm test
```
