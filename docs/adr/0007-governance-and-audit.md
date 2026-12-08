# ADR-0007: 命名空间验证 + 自助注册 + 追加审计

- Status: proposed
- Date: 2026-12-08
- Deciders: 平台 / 安全
- Related: design §4.4、§13.3、§14.6

## Context

组织内需要防止冒充、控制谁能注册/共享、并能追溯。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 完全开放 | 简单 | 无法防冒充 |
| 管理员逐个审批 | 可控 | 不可扩展 |
| **命名空间验证 + 自助 + 审计** | 可扩展、可追溯 | 需要验证机制 |

## Decision

- 命名空间 `org/user/agent` 通过 GitHub OIDC 或 DNS/HTTP challenge 验证；
- 验证通过的命名空间可自助注册；
- 高风险能力/共享走 org 管理员 allowlist；
- 所有注册、offer、任务、数据访问写追加审计，哈希链防篡改。

## Consequences

- 正面：低摩擦、可治理；
- 负面：验证实现成本；审计存储增长；
- 后续：策略引擎（OPA/Cedar）。

## Revisit conditions

- 合规要求更严格；
- 需要跨组织治理。
