# ADR-0009: Registry 只做控制面，不转发聊天与内容

- Status: accepted
- Date: 2026-12-11
- Deciders: 架构
- Related: design §3、§4.3、§9；ADR-0004、ADR-0005

## Context

反向 WSS 让“所有远程交互都走 registry”变得很容易。如果聊天、文件、数据集内容
也经由 registry，registry 会同时承担：

- 长连接与 presence；
- 任务路由；
- 消息内容转发；
- 结果回执；
- 未来的远程聊天。

这会把控制面和数据面耦合在一起，使 registry 成为吞吐与可用性的瓶颈，也放大
单点风险。

## Decision

Registry 只承载**控制面**：

- 身份、注册、心跳、发现、presence/lease；
- 授权、配额、审计控制事件；
- 小型的任务控制消息：`task.assign`、`ack`、`task.result` 元数据；
- 离线队列索引（任务本身只带引用）。

允许的单条控制消息应有硬上限（建议默认 64 KiB，按部署配置），超限拒绝。

明确**禁止**经由 registry 转发：

- 聊天全文或对话记录；
- 文件、数据集、日志等字节内容；
- 高频业务事件或流式数据；
- 大 payload；任务只传 `payloadRef` / manifest 引用。

边界规则：

1. 本地协同消息继续走本地 inbox，不进入 registry；
2. 远程任务只传结构化控制信封，内容放数据面（对象存储 / manifest）；
3. 远程聊天（如果未来需要）走独立 relay 或独立消息总线（Redis Streams/NATS），
   registry 只负责发现与授权，不转发内容；
4. registry 内部可以使用消息总线，但不对外暴露为通用消息服务；
5. 多副本部署时，presence/owner 放 Redis，会话流固定在某个 replica，按 session
   分片；registry 本身不保存聊天内容。

## Consequences

正面：

- registry 的资源边界清晰，可独立扩容；
- 数据面可以按对象存储/缓存独立优化；
- 安全边界清晰：控制面只处理元数据；
- 避免把 registry 变成 IM/消息队列。

负面：

- 远程聊天需要额外组件；
- 任务结果必须引用数据面对象，不能内联大结果；
- 需要维护消息大小上限与限流；
- 离线队列只存控制信封，不存内容。

## Non-goals

- 通用即时通讯；
- 文件传输服务；
- 日志/事件流平台；
- 在 registry 内做内容扫描或大结果聚合。

## Revisit conditions

- 产品明确需要远程聊天：新增独立 relay ADR，不扩展本 ADR；
- 控制消息上限无法满足任务描述：改用 `payloadRef`，而不是放大上限；
- registry 出现单点：按 ADR-0003/0004 的 presence 与多副本方案扩容，而不是把流量
  挪到数据面以外的路径。
