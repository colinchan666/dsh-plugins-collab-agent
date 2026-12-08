# ADR-0005: 结构化任务 + 幂等 + 检查点

- Status: proposed
- Date: 2026-12-08
- Deciders: 架构
- Related: design §4.3、§14.6

## Context

远程任务可能重复投递、断线、超时；对话消息无法可靠重试与审计。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 对话消息 | 简单 | 无状态、无法重试 |
| **结构化任务 + at-least-once** | 可重试、可审计 | 需要幂等 |
| exactly-once | 理想 | 分布式下代价高 |

## Decision

- 任务信封：`taskId`、`idempotencyKey`、`kind`、`payloadRef`、`deadline`、`attempt`；
- at-least-once 投递，worker 按 `idempotencyKey` 去重；
- 长任务支持检查点与进度事件；
- 取消为协作式事件；超时进死信；
- 结果为对象引用 + manifest。

## Consequences

- 正面：可靠、可观测、可重放；
- 负面：worker 需实现幂等；状态存储增加；
- 后续：引入工作流引擎（Temporal）。

## Revisit conditions

- 任务类型复杂到需要编排；
- 需要 exactly-once 语义。
