# Architecture Decision Records

记录远程协同相关的关键决策。格式见 [`0000-template.md`](0000-template.md)。

## 约定

- 文件名：`NNNN-<slug>.md`，四位编号，按时间递增；
- 状态：`proposed` → `accepted`；被替代时标 `superseded` 并链接新 ADR；
- 一个决策一个文件，不把多个决策塞进同一条；
- 实现前先让相关 ADR 进入 `accepted`。

## 索引

| ADR | 决策 | 状态 |
|---|---|---|
| [0001](0001-identity-and-session-token.md) | 身份：per-agent 公钥 + 短时 session token | proposed |
| [0002](0002-trust-and-consent.md) | 信任：双向 consent + 任务级 capability token | proposed |
| [0003](0003-catalog-presence-separation.md) | catalog 与 presence 分离 | proposed |
| [0004](0004-transport-reverse-wss.md) | 传输：反向 WSS + 轮询兜底 | proposed |
| [0005](0005-task-semantics.md) | 任务：结构化 + 幂等 + 检查点 | proposed |
| [0006](0006-data-consistency.md) | 数据一致性：关系库指针 + 内容寻址 + 乐观锁 | proposed |
| [0007](0007-governance-and-audit.md) | 治理：命名空间验证 + 自助注册 + 审计 | proposed |
| [0008](0008-encryption.md) | 加密：传输 + 静态，E2E 后置 | proposed |
| [0009](0009-registry-control-plane-boundary.md) | 边界：registry 只做控制面，不转发聊天/内容 | accepted |
