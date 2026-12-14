# P1b 报告：多副本与共享存储

> 结论：多副本路由抽象已实现；PostgreSQL 16 与 Redis 7 已在本机通过 Homebrew 安装（方案 C），
> 真实读写与发布订阅测试通过。完整 HTTP server 接 PostgreSQL 仍需异步 store 改造。

## 1. 本地环境

| 项 | 值 |
|---|---|
| 系统 | macOS 27.2.1 / arm64 |
| PostgreSQL | `postgresql@16`（brew services） |
| Redis | `redis`（brew services） |
| 数据库 | `collab`，已应用 `spike/registry/schema.sql` |
| 环境变量 | `COLLAB_PG_URL=postgres://cc@127.0.0.1:5432/collab`、`COLLAB_REDIS_URL=redis://127.0.0.1:6379` |

## 2. 已实现

### 2.1 Presence 抽象

- `src/presence.js`：`LocalBus` + `ReplicaPresence`；
- `attach` 写 owner，`dispatch` 本地优先、否则按 owner 发布到 bus；
- `test/multi-replica.test.mjs` 验证两个副本共享 store/bus 时的任务路由。

### 2.2 PostgreSQL Store

`src/postgres-store.js`：

- `register` / `get` / `list` / `heartbeat` / `remove` / `sweep`；
- 冲突 409、replace 递增 epoch、旧 token 失效；
- `sweep` 用 `::bigint` 避免 1.8e12 时间戳被推断为 integer。

### 2.3 Redis Bus

`src/redis-bus.js`：

- owner key + TTL（`SET ... EX`）；
- pub/sub 任务路由；
- `test/redis.test.mjs` 验证两个 `ReplicaPresence` 通过真实 Redis 路由任务。

### 2.4 完整 server e2e

`test/server-postgres-redis.test.mjs`：

- 两个 HTTP server 共享 `PostgresStore` 与不同的 `RedisBus`；
- 会话在 A 注册，WS 连到 B；
- 任务从 A 下发 → Redis owner 路由到 B → B 投递 → 回执 → B 查询结果。

### 2.5 共享离线队列

`src/queue.js`：

- `MemoryQueue`：单进程 FIFO；
- `RedisQueue`：`RPUSH` / `LPOP` / `LRANGE`，跨副本共享；
- WS 连接时 `drain` 队列并逐条下发。

`test/server-queue-redis.test.mjs`：A 入队、B 轮询领取、B 建流后 flush。

### 2.6 故障转移

`test/failover.test.mjs`：

- B 持有流并写入 owner（TTL 1s）；
- 模拟 B 崩溃（不清理 owner）；
- TTL 过期后 C attach；
- A 下发任务 → 路由到 C。

### 2.7 测试

```text
带真实后端: 40 / 40 pass
不带后端:   32 pass + 8 skip
```

测试串行（`--test-concurrency=1`），因为多个用例共享 `sessions` 表。

## 3. 未完成

| 项 | 说明 |
|---|---|
| 负载 | 无压测（心跳风暴、发现 QPS、任务吞吐） |
| 任务确认 | at-least-once，无显式 ack/重投 |
| 多区域 | 未考虑 Redis/PG 跨区延迟 |
| 故障转移 | 持有流的副本退出后的重连/owner 过期未测 |
| 负载 | 无压测 |

## 4. 运行手册

```bash
brew services start postgresql@16
brew services start redis
createdb -h 127.0.0.1 collab
psql -h 127.0.0.1 -d collab -f spike/registry/schema.sql

cd spike/registry
npm install pg redis
COLLAB_PG_URL=postgres://cc@127.0.0.1:5432/collab \
COLLAB_REDIS_URL=redis://127.0.0.1:6379 \
npm test
```

## 5. 下一步

1. 压测：心跳风暴、发现 QPS、任务吞吐；
2. 任务 ack/重投与死信；
3. 多区域部署与延迟；
4. P1c：插件接入 + 数据面 manifest。
