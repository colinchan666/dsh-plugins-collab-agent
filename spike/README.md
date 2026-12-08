# P0 Spike：A2A 描述符 + 心跳注册中心 + 发布 CLI

零依赖 Node 22 原型，用于验证：

1. DSH 会话能否用 A2A Agent Card 表达；
2. 心跳 + lease + 陈旧剔除是否够用；
3. CLI + 命名空间验证能否替代手写注册表。

## 目录

```text
spike/
  registry/     # HTTP 注册中心（node:http + 内存 store）
  cli/         # collab-registry publish/list/verify
  fixtures/    # 样例 agent card 与 card server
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
```

## 配置

| 环境变量 | 说明 |
|---|---|
| `PORT` | 注册中心端口，默认 8787 |
| `NAMESPACE_TOKENS` | `org=token,org2=token2` |
| `REGISTRY_TOKEN` | 可选的 `x-registry-token` |
| `COLLAB_REGISTRY` | CLI 目标地址 |
| `COLLAB_REGISTRY_TOKEN` | CLI 的 registry token |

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

## 说明

- 这是 spike：内存存储、单进程、无持久化、无 HA；
- 正式实现应替换为 PostgreSQL + Redis/NATS + 反向 WSS；
- 决策记录见 `docs/adr/`。
