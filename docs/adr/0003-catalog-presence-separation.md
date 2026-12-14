# ADR-0003: catalog 与 presence 分离

- Status: proposed
- Date: 2026-12-08
- Deciders: 架构
- Related: design §4.2、§12、§14.6

## Context

注册信息有两种生命周期：agent/能力/ACL 是持久的；会话在线状态是短暂的。混在一起会导致 GitOps 心跳爆炸或目录频繁抖动。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 单一存储 | 简单 | 无法同时满足持久与实时 |
| **catalog + presence 分离** | 各取所长 | 两套存储、需要 join |
| 全内存 | 实时 | 重启丢失、不可审计 |

## Decision

- **Catalog**：PostgreSQL（或 GitOps 清单），存 org/agent/能力/ACL/共享；
- **Presence**：Redis/NATS，存 session lease、在线列表、任务通道；
- API 层 join：发现时合并 catalog 与 presence。

## Consequences

- 正面：presence 丢失不影响注册；catalog 可审计；
- 负面：两套存储的运维与一致性；
- 后续：presence 可多区域。

## Revisit conditions

- 规模导致 join 成本高；
- 需要强一致在线状态。
