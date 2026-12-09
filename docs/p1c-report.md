# P1c 报告：插件接入与数据面 manifest

> 结论：注册中心工具已封装为可注册的插件工具集；数据面 manifest 拉取 + sha256 校验已实现并通过测试。
> 真实对象存储（S3/OSS）与正式插件配置尚未接入。

## 1. 插件接入原型

`spike/plugin/src/register.mjs`：

```js
registerRegistryTools(ctx, { registryUrl, registryToken })
```

- 复用 `spike/adapter` 的 6 个工具；
- 注册到 `ctx.tools.register`；
- 测试：`spike/plugin/test/register.test.mjs` 验证 6 个工具名与 execute 形状。

**未做**：把 `registerRegistryTools` 挂进 `dsh-collab/index.js` 的正式配置（`registry.mode=remote`）。
建议单独开 `feat/remote-registry` 分支，避免污染 1.0.x 发布线。

## 2. 数据面 manifest 拉取

### Gateway

`spike/data-gateway/src/server.js`：

```text
GET /v1/datasets/{name}/manifest?version=
GET /v1/datasets/{name}/files?version=&path=
```

- 基于本地 `DataStore.manifest()`；
- 只服务 manifest 中列出的文件；
- 路径解析后必须在版本目录内。

### Client

`spike/data-client/src/client.js`：

```js
const client = createDataClient({ gatewayUrl })
const manifest = await client.manifest('team-sales')
await client.pull('team-sales', { dest: './data' })  // 逐文件 sha256 校验
```

- `pull` 下载每个文件并校验 sha256；
- 哈希不匹配直接抛错；
- `oversized` 文件跳过（与 manifest 上限一致）。

## 3. 测试

| 套件 | 结果 |
|---|---|
| spike/data-gateway | 3 / 3 pass |
| spike/plugin | 1 / 1 pass |

覆盖：manifest、pull、篡改检测、未知数据集、路径逃逸。

## 4. 未完成

| 项 | 说明 |
|---|---|
| 正式插件接入 | 需要 `dsh-collab` 配置与工具注册 |
| 对象存储 | S3/OSS 预签名 URL 未实现 |
| 上传 | P1 只做拉取 |
| ACL | gateway 目前无鉴权（spike） |
| 大文件 | 未做分片/断点续传 |

## 5. 下一步

1. `feat/remote-registry` 分支：`registry.mode=remote` + 工具注册；
2. 数据面换 S3/OSS 预签名；
3. ACL：复用现有 owner/writer/auditor/shared 语义；
4. 大文件分片与断点续传。
