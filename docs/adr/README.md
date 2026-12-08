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
