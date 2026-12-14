# ADR-0004: 反向 WSS 为主，轮询兜底

- Status: proposed
- Date: 2026-12-08
- Deciders: 架构
- Related: design §3、§4.3、§14.6

## Context

agent 运行在用户机器上，通常不可入站；任务需要秒级下发；弱网/代理环境需要兜底。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 直连入站 | 简单、低延迟 | NAT/防火墙不可行 |
| **反向 WSS** | 穿透 NAT、双向 | 需要 relay、长连接运维 |
| gRPC bidi | 高效 | 代理兼容性差 |
| 轮询 | 最简单 | 秒级延迟、浪费请求 |

## Decision

- 会话启动后建立反向 WSS 长连接；
- 消息用 JSON-RPC 信封，带 `id`/`idempotencyKey`；
- 大负载只传对象引用，不塞消息体；
- 断线后指数退避重连；无法长连接时降级为轮询。

## Consequences

- 正面：NAT 友好、实时；
- 负面：relay 成为关键组件；需要心跳、背压、重连；
- 后续：QUIC/WebTransport。

## Revisit conditions

- 组织内网要求 gRPC；
- relay 成为单点。
