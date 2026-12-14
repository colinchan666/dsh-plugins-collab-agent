# ADR-0008: 传输 + 静态加密，E2E 后置

- Status: proposed
- Date: 2026-12-08
- Deciders: 安全 / 架构
- Related: design §6、§5.5、§14.6

## Context

共享数据可能敏感；注册中心/网关是否需要看到明文，影响扫描、索引与配额。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 仅传输加密 | 简单 | 静态数据暴露 |
| 传输 + 静态（KMS） | 常规合规 | 平台可见明文 |
| E2E（客户端密钥） | 平台不可见 | 无法服务端扫描/索引 |

## Decision

- 现在：TLS + 对象存储静态加密（平台 KMS）；
- E2E 作为按数据集的 opt-in，密钥由 owner 管理，平台只存密文；
- E2E 数据集的服务端 DLP/扫描关闭，改由客户端执行；
- manifest 可选 Ed25519 签名。

## Consequences

- 正面：默认合规、成本低；
- 负面：E2E 下运维能力受限；
- 后续：客户 KMS / BYOK。

## Revisit conditions

- 强监管行业客户；
- 跨组织共享要求平台不可见。
