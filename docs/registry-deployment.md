# Registry 原生部署（无 Docker）

本部署方式直接运行 Node 进程，不依赖 Docker、Kubernetes 或 Helm。适用于
单机小团队和已有 Postgres/Redis 的组织。

## 1. 依赖

- Node.js 22+；
- 单机：SQLite（Node 内置 `node:sqlite`）；
- 多机：PostgreSQL 14+、Redis 6+；
- 可选：Caddy/Nginx 提供 TLS 和反向代理。

```bash
cd spike/registry
npm install          # 多机部署时安装 pg / redis
```

## 2. 单机（SQLite）

```bash
cd spike/registry
NAMESPACE_TOKENS='org-quant=dev-quant' \
REGISTRY_TOKEN='change-me' \
DB_FILE="$HOME/.dsh/collab-registry.db" \
PORT=8787 \
node src/main.js
```

- SQLite 文件自动建表；
- 适合同机多进程（WAL）；
- 不适合多机共享。

## 3. 多机（PostgreSQL + Redis）

```bash
psql "$DATABASE_URL" -f spike/registry/schema.sql

cd spike/registry
DATABASE_URL='postgres://user:pass@db:5432/collab' \
REDIS_URL='redis://redis:6379' \
NAMESPACE_TOKENS='org-quant=dev-quant' \
REGISTRY_TOKEN='change-me' \
TASK_TTL_MS=86400000 \
PORT=8787 \
node src/main.js
```

- `DATABASE_URL` 启用 `PostgresStore` 和 `PostgresTaskStore`；
- `REDIS_URL` 启用 presence/owner 与离线队列；
- 多副本共享 task owner 和 result；
- 反向 WSS 按会话固定在某个 replica，owner 映射在 Redis。

## 4. 环境变量

| 变量 | 说明 |
|---|---|
| `PORT` | 监听端口，默认 8787 |
| `NAMESPACE_TOKENS` | `namespace=token` 逗号分隔 |
| `REGISTRY_TOKEN` | 管理 API 的 `x-registry-token` |
| `DB_FILE` | SQLite 文件路径（单机） |
| `DATABASE_URL` | PostgreSQL 连接串（多机） |
| `REDIS_URL` | Redis 连接串（多机） |
| `TASK_TTL_MS` | task owner/result 保留时间，默认 24h |
| `AUDIT_TTL_MS` | audit_events 保留时间，默认 30 天 |
| `RESULT_RETRY_MS` | 未 ack 结果的重发间隔，默认 10s |
| `MAX_RESULT_NOTIFICATIONS` | 单个结果最多周期重发次数，默认 5 |
| `OIDC_ISSUER` | OIDC issuer |
| `OIDC_AUDIENCE` | OIDC audience，默认 `collab-registry` |
| `OIDC_JWKS_URL` | JWKS 地址 |

## 5. 进程守护

### systemd

```ini
[Unit]
Description=DSH Collab Registry
After=network.target

[Service]
Type=simple
User=dsh-collab
WorkingDirectory=/opt/dsh-collab/spike/registry
EnvironmentFile=/etc/dsh-collab/registry.env
ExecStart=/usr/bin/node src/main.js
Restart=on-failure
RestartSec=2

[Install]
WantedBy=multi-user.target
```

`/etc/dsh-collab/registry.env` 权限 0600：

```text
DATABASE_URL=postgres://...
REDIS_URL=redis://...
NAMESPACE_TOKENS=org-quant=...
REGISTRY_TOKEN=...
```

### launchd（macOS）

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.dsh.collab-registry</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>src/main.js</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/opt/dsh-collab/spike/registry</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key><string>8787</string>
    <key>NAMESPACE_TOKENS</key><string>org-quant=...</string>
    <key>REGISTRY_TOKEN</key><string>...</string>
    <key>DATABASE_URL</key><string>postgres://...</string>
    <key>REDIS_URL</key><string>redis://...</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
```

保存为 `~/Library/LaunchAgents/dev.dsh.collab-registry.plist`，然后：

```bash
launchctl load ~/Library/LaunchAgents/dev.dsh.collab-registry.plist
```

## 6. TLS 与反向代理

Caddy 示例：

```caddyfile
registry.example.com {
  reverse_proxy 127.0.0.1:8787
}
```

Caddy 会自动处理 TLS 和 WebSocket 升级；Nginx 需要显式配置
`proxy_set_header Upgrade $http_upgrade;` 与 `proxy_set_header Connection "upgrade";`。

## 7. 管理页

```text
http://127.0.0.1:8787/admin
```

- 输入 `REGISTRY_TOKEN` 后查看会话和最近任务；
- 数据接口：`GET /v1/admin/overview`，带 `x-registry-token`；
- 只读，不提供删除/重派操作。

## 8. 健康检查与升级

```bash
curl -fsS http://127.0.0.1:8787/health
```

升级：

1. 停进程；
2. 更新代码；
3. 执行 `schema.sql`（PostgreSQL）；
4. 启动；
5. 验证 `/health`、`/admin`、`/v1/sessions`。

SQLite 升级前备份 `DB_FILE`。

## 9. 安全注意

- `REGISTRY_TOKEN`、`NAMESPACE_TOKENS` 不要写入仓库；
- 进程运行账户只读代码目录，写权限限于数据库/SQLite 文件；
- 公网部署必须 TLS；
- OIDC 生产环境固定 issuer 和 JWKS；
- 管理页只暴露在内网或经反向代理鉴权。

## 10. 数据网关（独立进程，无 Docker）

数据网关与 registry 分开部署，只负责 manifest 和文件读取。它读取同一个
`COLLAB_SHARED_ROOT` 下的 `data/` 目录。

```bash
cd spike/data-gateway
COLLAB_SHARED_ROOT=/srv/dsh-collab/shared \
DATA_GATEWAY_TOKEN='change-me' \
DATA_GATEWAY_DATASETS='quant-sales,quant-orders' \
PORT=8790 \
node src/main.js
```

| 变量 | 说明 |
|---|---|
| `COLLAB_SHARED_ROOT` | 必填，包含 `data/` 的共享根 |
| `PORT` | 默认 8790 |
| `DATA_GATEWAY_TOKEN` | 单 token 模式的 Bearer token；回退 `REGISTRY_TOKEN` |
| `DATA_GATEWAY_NAMESPACE_TOKENS` | `namespace=token` 逗号分隔；启用后按 namespace 绑定 token |
| `DATA_GATEWAY_DATASETS` | 逗号分隔白名单；支持 `dataset` 或 `namespace:dataset`；为空表示允许所有已发布数据集 |
| `REGISTRY_URL` | 启用后向 registry 查询数据集 ACL，替代环境变量白名单 |
| `REGISTRY_TOKEN` | 调用 registry 管理/授权接口的 `x-registry-token` |

插件侧：

```yaml
    registryDataUrl: http://127.0.0.1:8790
    registryDataToken: change-me
```

- 插件发送 `x-collab-namespace: <namespace>`；
- 启用 `DATA_GATEWAY_NAMESPACE_TOKENS` 时，token 必须与该 namespace 绑定；
- 未带 namespace/token → 401；
- 不在白名单 → 403；
- 路径逃逸 → 400/404。

启用 `REGISTRY_URL` 后：

```text
gateway → POST /v1/datasets/<name>/authorize
```

- 30s 缓存；
- registry 不可用 → fail closed；
- 不再使用 `DATA_GATEWAY_DATASETS`。

systemd 单元与 registry 类似，`WorkingDirectory` 指向 `spike/data-gateway`，
`EnvironmentFile` 放 token 和 registry 地址。

## 11. 审计与负载测试

### 审计

`datasets` / `dataset_acl` 的变更和 authorize 决策写入 `audit_events`：

```text
GET /v1/admin/audit?kind=dataset.publish&datasetName=quant-sales&limit=50&offset=0
```

- 需要 `x-registry-token`；
- `AUDIT_TTL_MS` 控制保留时间，默认 30 天；
- sweeper 每 10 秒清理过期事件。

### 负载测试

```bash
cd spike/registry
REGISTRY_URL=http://127.0.0.1:8787 LOAD_SESSIONS=20 LOAD_TASKS=200 npm run load
```

输出注册会话数、投递数、p50/p95/max 延迟。多副本时可分别对两个 replica
运行，或用反向代理轮询。

## 12. 双 replica + 反向代理压测（开发/验证）

仓库提供一个无 Docker 的双 replica 启动器：

```bash
cd spike/registry
DATABASE_URL=postgres://user:pass@db:5432/collab \
REDIS_URL=redis://redis:6379 \
PORT_A=8891 PORT_B=8892 PROXY_PORT=8893 \
NAMESPACE_TOKENS='org-quant=dev-quant' \
REGISTRY_TOKEN='dev-registry' \
node scripts/replicas.mjs
```

启动后：

```text
replica A: http://127.0.0.1:8891
replica B: http://127.0.0.1:8892
proxy:     http://127.0.0.1:8893   (HTTP 轮询 + WebSocket upgrade)
```

压测：

```bash
cd spike/registry
REGISTRY_URL=http://127.0.0.1:8893 \
LOAD_SESSIONS=10 LOAD_TASKS=60 \
REGISTRY_TOKEN='dev-registry' \
npm run load
```

示例结果：

```text
registered 10 sessions
delivered 60/60
p50=1ms p95=2ms max=6ms
```

该链路验证：

- 注册/会话可能落在 A，流可能落在 B；
- Redis presence/owner 负责跨 replica 路由；
- PostgreSQL 共享 task owner/result；
- 代理同时转发 HTTP 和 WSS。

注意：`scripts/replicas.mjs` 是开发验证器，不是生产网关；生产应使用
Caddy/Nginx 并加健康检查、限流和 TLS。

## 13. 指标

Registry 暴露推送/确认指标：

```text
GET /v1/admin/metrics      (x-registry-token)
GET /metrics               (Prometheus text)
```

字段：

| 指标 | 说明 |
|---|---|
| `resultNotifyAttempts` | 结果推送尝试次数 |
| `resultNotifyDelivered` | 成功送达 requester 的次数 |
| `resultRetryAttempts` | 未 ack 结果的周期重发次数 |
| `resultAck` | 插件确认次数 |
| `resultLatencyCount` / `resultLatencySum` | 任务派发到结果回传的延迟 |
| `resultLatencyBuckets` | 10/50/100/250/500/1000/2500/5000/10000ms 桶 |
| `failureKinds` | 失败分类计数：`execution` / `timeout` / `cancelled` / `failed` / `rejected` |

`failureKind` 由 registry 做白名单校验，非白名单值归为 `failed`。

Prometheus：

```text
collab_result_notify_attempts
collab_result_notify_delivered
collab_result_retry_attempts
collab_result_acked
```

Prometheus 额外输出：

```text
collab_task_result_latency_ms_bucket{le="10"}
collab_task_result_latency_ms_sum
collab_task_result_latency_ms_count
```

失败分类也会输出：

```text
collab_task_failures_total{kind="timeout"}
```

插件侧的轮询指标和 SLA 显示在 **Remote registry** 面板：

```text
attempts / hits / 404 / errors
completed / failed / cancelled / success rate
```

Registry 的窗口指标：

```text
GET /v1/admin/metrics?windowMs=3600000
```

返回 `window`：

```json
{
  "windowMs": 3600000,
  "count": 10,
  "completed": 9,
  "successRate": 90,
  "p50": 12,
  "p95": 45,
  "p99": 60,
  "failureKinds": { "timeout": 1 }
}
```

插件侧 SLA 同时显示 p50/p95，窗口可在面板选择 1 小时 / 24 小时 / 7 天；
默认窗口由 `remoteSlaWindowMs` 配置。

指标是进程内存计数，registry 重启后归零；多副本需要各自抓取后聚合。
