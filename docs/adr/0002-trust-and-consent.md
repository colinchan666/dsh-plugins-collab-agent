# ADR-0002: 双向 consent + 任务级 capability token

- Status: proposed
- Date: 2026-12-08
- Deciders: 架构 / 安全
- Related: design §4.4、§14.6

## Context

supervisor 会调度其他用户的 worker。风险：未授权调用、越权访问数据、无法快速撤销。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| supervisor 单方授权 | 简单 | 无法保护 worker 所有者 |
| worker 所有者单方同意 | 保护 worker | supervisor 无法治理 |
| **双向 consent + 任务级 token** | 双方可控、可撤销 | 多一步 UX、需要签发 |

## Decision

1. worker 所有者在注册 agent 时声明可接受的 offer 范围；
2. supervisor 发起 offer，worker 所有者接受后才建立关系；
3. 每个任务签发 capability token：绑定 supervisor/worker/session、动作、数据范围、TTL；
4. 注册中心在任务下发与数据访问时校验 token。

## Consequences

- 正面：最小权限、可撤销、可审计；
- 负面：需要 token 签发与校验服务；offline 任务需要预签发；
- 后续：组织策略可批量授权。

## Revisit conditions

- 跨组织联邦；
- 需要“管理员代授”场景；
- token 签发成为瓶颈。
