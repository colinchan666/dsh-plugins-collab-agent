# P1b 报告：多副本与共享存储

> 结论：多副本路由抽象已实现并验证；PostgreSQL/Redis 的**真实服务未在本机运行**（环境无 Docker），只提供了 schema 与 compose。

## 1. 已实现

### 1.1 Presence 抽象

```text
LocalBus             进程内 owner 表 + 订阅（单机/测试）
ReplicaPresence      每个副本的本地流 + 跨副本路由
  attach(session, ws)  → 本地流 + bus.setOwner
  dispatch(session)    → 本地有流直接发；否则按 owner 发到 bus
  detach(session)      → 清理 owner
```

- 生产把 `LocalBus` 换成 Redis：`SET collab:owner:<id> <replica> EX ttl` + pub/sub；
- 任务按 at-least-once 投递，重复由任务幂等键去重（P1 补）。

### 1.2 多副本测试

`test/multi-replica.test.mjs`：

- 两个 server 实例共享 `RegistryStore` 与 `LocalBus`；
- 会话在副本 A 注册，WS 连到副本 B；
- 任务从 A 下发 → A 无本地流 → 按 owner 发布 → B 投递 → 客户端回执 → B 查询结果。

结果：31 / 31 pass。

### 1.3 PostgreSQL schema / Redis 拓扑

- `spike/registry/schema.sql`：sessions / tasks / task_results / presence_owners；
- `spike/registry/docker-compose.yml`：Postgres 16 + Redis 7。

## 2. 未验证

| 项 | 原因 |
|---|---|
| 真实 PostgreSQL 读写 | 环境无 Docker/psql |
| 真实 Redis owner + pub/sub | 环境无 redis-server |
| 多副本离线队列 | 当前队列在副本内存；需 Redis List |
| 故障转移 | owner key TTL 过期后的重连未测 |
| 负载 | 无压测 |

## 3. 运行手册（有 Docker 的机器）

```bash
cd spike/registry
docker compose up -d
# 后续：DATABASE_URL=postgres://collab:collab@127.0.0.1:5432/collab
#       REDIS_URL=redis://127.0.0.1:6379
```

## 4. 下一步

1. 实现 `RedisBus`（owner + pub/sub）与 `PostgresStore`（异步接口）；
2. 离线队列改 Redis List；
3. 故障转移测试（kill 持有流的副本，客户端重连）；
4. 压测：心跳风暴、发现 QPS、任务吞吐。
