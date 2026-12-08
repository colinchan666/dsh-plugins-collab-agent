# ADR-0001: per-agent 公钥 + 短时 session token

- Status: proposed
- Date: 2026-12-08
- Deciders: 架构 / 安全
- Related: design §4.1、§13.4、§14.6

## Context

DSH 协同会话短暂、运行在用户机器上、可能在 NAT 后。注册中心需要：

- 能证明“这个会话属于某个 org 的某个 agent”；
- 能快速吊销（用户离职、agent 下线、密钥泄露）；
- 不把长期密钥放在用户机器上。

## Options

| 选项 | 优点 | 缺点 |
|---|---|---|
| 仅 per-session token | 简单、短时 | 每次会话都要签发，无法离线验证 agent 身份 |
| 仅 per-agent key | 稳定、可签名 | 长期密钥落盘，吊销粒度粗 |
| **per-agent key + 短时 session token** | 稳定身份 + 短时凭证 | 需要密钥托管/轮换与签发服务 |

## Decision

采用混合模型：

1. agent 在注册时登记公钥（catalog 持久）；
2. 会话启动时用 agent 私钥签名 challenge，换取短时 session token（绑定 org/agent/session/能力，TTL = lease）；
3. 注册中心用公钥验签，签发 token；
4. 吊销：删除/停用 agent 公钥，已签发 token 到期失效；可选 CRL。

## Consequences

- 正面：长期密钥不随会话传输；吊销粒度到 agent；支持离线验签；
- 负面：需要密钥生成/存储/轮换；首启需要一次在线换取 token；
- 后续：若组织 IdP 支持 workload identity（SPIFFE/OIDC），可替换 challenge 流程。

## Revisit conditions

- 组织统一采用 SPIFFE/SVID；
- 需要跨组织身份映射；
- 密钥托管成本过高。
